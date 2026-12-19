import "server-only";

import { randomUUID } from "node:crypto";
import type { H3VideoJob, Prisma } from "@prisma/client";
import { after } from "next/server";

import { db } from "@/lib/db";
import { assertUserGenerationAllowed } from "@/lib/risk/engine";
import { checkGenerationInput } from "@/lib/moderation/check";
import {
  buildH3CreateJobPayload,
  filterAllowedH3Presets,
  getPresetByName,
  H3_DEFAULT_PRESETS,
  type H3CreateJobInput,
  type H3VideoJobDTO,
  type H3VideoJobStatus,
  type VideoQuotaSummary,
} from "./catalog";
import {
  cancelH3Job,
  createH3Job,
  deleteH3Job,
  downloadH3MediaBuffer,
  fetchH3Presets,
  getH3Job,
  getH3JobByRequestId,
  H3_MAX_VIDEO_DOWNLOAD_BYTES,
  H3_UPSTREAM_JOB_STATUSES,
  H3ApiError,
  normalizeH3JobId,
  openH3MediaStream,
  type H3UpstreamJob,
} from "./client";
import {
  buildR2PublicUrl,
  getH3VideoConfig,
  type ResolvedH3VideoConfig,
  type ResolvedR2Config,
} from "./config";
import { ACTIVE_STATUSES, getVideoQuota, releaseVideoQuotaReservation, reserveVideoQuota } from "./quota";
import { deleteR2Objects, persistH3MediaStreamToR2 } from "./r2-storage";

const PERSIST_ERROR_COOLDOWN_MS = 5 * 60 * 1000;
const PERSISTING_STALE_MS = 10 * 60 * 1000;
const SUBMITTING_HARD_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const PERSISTING_PROGRESS_TEXT = "正在后台转存到云端永久存储…";

function canAutoRetryPersist(job: H3VideoJob, now = Date.now(), force = false): boolean {
  return force || !job.persistError || now - job.updatedAt.getTime() >= PERSIST_ERROR_COOLDOWN_MS;
}

function parseBeijingTimestamp(raw: string | null | undefined): Date | null {
  if (!raw || !raw.trim()) return null;
  const iso = `${raw.trim().replace(" ", "T")}+08:00`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseAssetSummary(raw: Prisma.JsonValue | null): H3VideoJobDTO["assetSummary"] {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    return {
      images: typeof obj.images === "number" ? obj.images : 0,
      refVideos: typeof obj.refVideos === "number" ? obj.refVideos : 0,
      refAudios: typeof obj.refAudios === "number" ? obj.refAudios : 0,
      hasSourceVideo: Boolean(obj.hasSourceVideo),
    };
  }
  return { images: 0, refVideos: 0, refAudios: 0, hasSourceVideo: false };
}

export function serializeH3VideoJob(job: H3VideoJob, r2Config?: ResolvedR2Config | null): H3VideoJobDTO {
  const status = job.status as H3VideoJobStatus;
  const storageBackend =
    job.storageBackend === "r2" || job.storageBackend === "expired"
      ? job.storageBackend
      : "upstream";
  const upstreamMediaReady = (status === "done" || status === "persisting") && storageBackend !== "expired";
  const hasVideo =
    storageBackend === "r2"
      ? Boolean(job.r2VideoKey)
      : upstreamMediaReady && job.hasUpstreamVideo;
  const hasPoster =
    storageBackend === "r2"
      ? Boolean(job.r2PosterKey)
      : upstreamMediaReady && job.hasUpstreamPoster;

  const r2VideoUrl = storageBackend === "r2" && job.r2VideoKey
    ? r2Config === undefined ? job.r2VideoUrl : buildR2PublicUrl(r2Config, job.r2VideoKey)
    : null;
  const r2PosterUrl = storageBackend === "r2" && job.r2PosterKey
    ? r2Config === undefined ? job.r2PosterUrl : buildR2PublicUrl(r2Config, job.r2PosterKey)
    : null;

  const videoUrl = hasVideo
    ? r2VideoUrl || `/api/video/jobs/${job.id}/media?kind=video`
    : null;
  const downloadUrl = hasVideo
    ? `/api/video/jobs/${job.id}/media?kind=video&download=1`
    : null;
  const posterUrl = hasPoster
    ? r2PosterUrl || `/api/video/jobs/${job.id}/media?kind=poster`
    : null;

  return {
    id: job.id,
    h3JobId: job.h3JobId,
    modeKind: job.modeKind === "workflow" ? "workflow" : "preset",
    modeName: job.modeName,
    modeLabel: job.modeLabel || job.modeName,
    prompt: job.prompt,
    width: job.width,
    height: job.height,
    seconds: job.seconds,
    samplerSteps: job.samplerSteps,
    interpolate: job.interpolate,
    status,
    progressText: job.progressText,
    errorMessage: job.errorMessage,
    hasVideo,
    hasPoster,
    storageBackend,
    videoUrl,
    downloadUrl,
    posterUrl,
    persistError: job.persistError,
    assetSummary: parseAssetSummary(job.assetSummaryJson),
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
    createdAt: job.createdAt.toISOString(),
  };
}

function assertH3Available(config: ResolvedH3VideoConfig, isAdmin: boolean) {
  if (!config.enabled && !isAdmin) {
    throw new Error("视频生成功能暂未开放");
  }
  if (!config.cardCode) {
    throw new Error("管理员尚未配置 H3 视频卡密");
  }
}

function scheduleBackgroundWork(work: () => Promise<void>) {
  try {
    after(work);
  } catch {
    void work().catch((error) => console.error("Failed to finish H3 media persistence", error));
  }
}

async function schedulePersistCompletedJobToR2(
  job: H3VideoJob,
  config: ResolvedH3VideoConfig,
): Promise<H3VideoJob> {
  if (!config.r2 || !job.h3JobId || job.r2VideoKey) {
    return job;
  }

  // 原子抢占持久化权，避免并发轮询重复上传同一份视频
  const claimed = await db.h3VideoJob.updateMany({
    where: {
      id: job.id,
      r2VideoKey: null,
      status: { in: ["pending", "running", "done"] },
    },
    data: {
      status: "persisting",
      progressText: PERSISTING_PROGRESS_TEXT,
    },
  });
  if (claimed.count === 0) {
    return (await db.h3VideoJob.findUnique({ where: { id: job.id } })) ?? job;
  }

  const claimedJob = { ...job, status: "persisting", progressText: PERSISTING_PROGRESS_TEXT };
  scheduleBackgroundWork(() => runPersistCompletedJobToR2(claimedJob, config));
  return claimedJob;
}

async function runPersistCompletedJobToR2(
  job: H3VideoJob,
  config: ResolvedH3VideoConfig,
): Promise<void> {
  if (!config.r2 || !job.h3JobId) return;

  try {
    const posterData = job.hasUpstreamPoster
      ? await downloadH3MediaBuffer(config.baseUrl, config.cardCode, job.h3JobId, "poster").catch(() => null)
      : null;
    const videoData = await openH3MediaStream(
      config.baseUrl,
      config.cardCode,
      job.h3JobId,
      "video",
    );
    const stored = await persistH3MediaStreamToR2(config.r2, {
      userId: job.userId,
      jobId: job.id,
      videoStream: videoData.stream,
      videoContentType: videoData.contentType,
      videoMaxBytes: H3_MAX_VIDEO_DOWNLOAD_BYTES,
      posterBytes: posterData?.buffer ?? null,
      posterContentType: posterData?.contentType,
    });

    const updated = await db.h3VideoJob.updateMany({
      where: { id: job.id, status: "persisting" },
      data: {
        status: "done",
        progressText: "已完成（已持久保存）",
        storageBackend: "r2",
        r2VideoKey: stored.r2VideoKey,
        r2VideoUrl: stored.r2VideoUrl,
        r2PosterKey: stored.r2PosterKey,
        r2PosterUrl: stored.r2PosterUrl,
        persistError: null,
      },
    });
    if (updated.count === 0) {
      await deleteR2Objects(config.r2, [stored.r2VideoKey, stored.r2PosterKey]).catch(() => undefined);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "R2 转存失败";
    // 转存失败不阻塞播放/下载（先保留 H3 3天云端访问），并记录错误供下次自动重试
    await db.h3VideoJob
      .updateMany({
        where: { id: job.id, status: "persisting" },
        data: {
          status: "done",
          progressText: "已完成",
          storageBackend: "upstream",
          persistError: message.slice(0, 300),
        },
      })
      .catch((updateError) => {
        console.error("[h3-video] Failed to record persist error", {
          jobId: job.id,
          error: updateError instanceof Error ? updateError.message : String(updateError),
        });
      });
  }
}

async function applyUpstreamSnapshot(
  job: H3VideoJob,
  upstream: H3UpstreamJob,
  config: ResolvedH3VideoConfig,
): Promise<H3VideoJob> {
  const normalizedH3JobId = normalizeH3JobId(upstream.id);
  if (!H3_UPSTREAM_JOB_STATUSES.has(upstream.status)) {
    throw new H3ApiError(502, "invalid_job_status", `H3 返回了未知任务状态：${String(upstream.status)}`);
  }
  const isTerminalFailure = upstream.status === "failed" || upstream.status === "cancelled";
  const nextStorageBackend =
    job.r2VideoKey
      ? "r2"
      : upstream.status === "done" && !upstream.has_video
        ? "expired"
        : "upstream";

  const update = {
    where: { id: job.id, status: job.status, updatedAt: job.updatedAt },
    data: {
      h3JobId: normalizedH3JobId,
      status: upstream.status,
      progressText: upstream.progress || (upstream.status === "done" ? "已完成" : ""),
      errorMessage: upstream.error || null,
      width: upstream.width ?? job.width,
      height: upstream.height ?? job.height,
      seconds: upstream.seconds != null ? Math.round(upstream.seconds) : job.seconds,
      hasUpstreamVideo: upstream.has_video,
      hasUpstreamPoster: upstream.has_poster,
      storageBackend: nextStorageBackend,
      startedAt: parseBeijingTimestamp(upstream.started_at) ?? job.startedAt,
      finishedAt: parseBeijingTimestamp(upstream.finished_at) ?? job.finishedAt,
    },
  } satisfies Prisma.H3VideoJobUpdateManyAndReturnArgs;

  const updated = isTerminalFailure
    ? await db.$transaction(async (tx) => {
        const [row] = await tx.h3VideoJob.updateManyAndReturn(update);
        if (row) await releaseVideoQuotaReservation(job.id, new Date(), tx);
        return row;
      })
    : (await db.h3VideoJob.updateManyAndReturn(update))[0];

  if (!updated) {
    return (await db.h3VideoJob.findUnique({ where: { id: job.id } })) ?? job;
  }

  if (upstream.status === "done" && upstream.has_video && config.r2 && !updated.r2VideoKey) {
    return schedulePersistCompletedJobToR2(updated, config);
  }

  return updated;
}

export async function syncH3VideoJobRecord(
  job: H3VideoJob,
  config: ResolvedH3VideoConfig,
  options?: { forcePersistRetry?: boolean },
): Promise<H3VideoJob> {
  if (!config.cardCode) return job;

  // 若先前在 persisting 卡住超过 10 分钟（例如容器重启），重置回 done 以便重拾
  if (job.status === "persisting" && Date.now() - job.updatedAt.getTime() > PERSISTING_STALE_MS) {
    const [resetJob] = await db.h3VideoJob.updateManyAndReturn({
      where: { id: job.id, status: "persisting", updatedAt: job.updatedAt },
      data: { status: "done" },
    });
    if (!resetJob) {
      return (await db.h3VideoJob.findUnique({ where: { id: job.id } })) ?? job;
    }
    job = resetJob;
  }

  if (job.status === "done" && job.r2VideoKey) {
    return job;
  }
  if (job.status === "failed" || job.status === "cancelled") {
    return job;
  }
  if (job.status === "persisting") {
    return job;
  }

  if (job.status === "done" && !job.r2VideoKey && config.r2 && job.hasUpstreamVideo && job.h3JobId) {
    return canAutoRetryPersist(job, Date.now(), options?.forcePersistRetry)
      ? schedulePersistCompletedJobToR2(job, config)
      : job;
  }

  try {
    let upstream: H3UpstreamJob | null = null;
    if (job.h3JobId != null) {
      upstream = await getH3Job(config.baseUrl, config.cardCode, job.h3JobId);
    } else {
      upstream = await getH3JobByRequestId(config.baseUrl, config.cardCode, job.clientRequestId);
      if (!upstream && Date.now() - job.createdAt.getTime() > 90_000) {
        const updated = await db.$transaction(async (tx) => {
          const [row] = await tx.h3VideoJob.updateManyAndReturn({
            where: { id: job.id, status: job.status, updatedAt: job.updatedAt },
            data: {
              status: "failed",
              errorMessage: "任务提交超时且未在 H3 平台创建，已自动退回次数",
              finishedAt: new Date(),
            },
          });
          if (row) await releaseVideoQuotaReservation(job.id, new Date(), tx);
          return row;
        });
        return updated ?? (await db.h3VideoJob.findUnique({ where: { id: job.id } })) ?? job;
      }
    }

    if (!upstream) return job;
    return await applyUpstreamSnapshot(job, upstream, config);
  } catch (error) {
    if (error instanceof H3ApiError && error.status === 404 && job.h3JobId != null) {
      const updated = await db.$transaction(async (tx) => {
        const [row] = await tx.h3VideoJob.updateManyAndReturn({
          where: { id: job.id, status: job.status, updatedAt: job.updatedAt },
          data:
            job.status === "done"
              ? { storageBackend: "expired", hasUpstreamVideo: false, hasUpstreamPoster: false }
              : {
                  status: "failed",
                  errorMessage: "H3 侧任务记录不存在，已自动退回次数",
                  finishedAt: new Date(),
                },
        });
        if (row && job.status !== "done") await releaseVideoQuotaReservation(job.id, new Date(), tx);
        return row;
      });
      return updated ?? (await db.h3VideoJob.findUnique({ where: { id: job.id } })) ?? job;
    }

    console.error("[h3-video] syncH3VideoJobRecord failed", {
      jobId: job.id,
      h3JobId: job.h3JobId,
      status: job.status,
      error: error instanceof Error ? error.message : String(error),
    });

    if (
      job.status === "submitting" &&
      job.h3JobId == null &&
      Date.now() - job.createdAt.getTime() > SUBMITTING_HARD_TIMEOUT_MS
    ) {
      const updated = await db.$transaction(async (tx) => {
        const [row] = await tx.h3VideoJob.updateManyAndReturn({
          where: { id: job.id, status: "submitting", updatedAt: job.updatedAt },
          data: {
            status: "failed",
            errorMessage: "任务提交长期无法同步上游状态，已自动退回次数",
            finishedAt: new Date(),
          },
        });
        if (row) await releaseVideoQuotaReservation(job.id, new Date(), tx);
        return row;
      });
      return updated ?? (await db.h3VideoJob.findUnique({ where: { id: job.id } })) ?? job;
    }
    return job;
  }
}

export async function submitH3VideoJob(input: {
  userId: string;
  isAdmin: boolean;
  body: H3CreateJobInput;
}): Promise<{ job: H3VideoJobDTO; quota: VideoQuotaSummary }> {
  await assertUserGenerationAllowed(input.userId);
  const config = await getH3VideoConfig();
  assertH3Available(config, input.isAdmin);

  const { presets: rawPresets } = await fetchH3Presets(config.baseUrl, config.cardCode).catch(() => ({
    presets: H3_DEFAULT_PRESETS,
    source: "fallback" as const,
  }));
  const presets = filterAllowedH3Presets(rawPresets);
  const preset = getPresetByName(presets, input.body.modeName);
  if (!preset) {
    throw new Error("当前仅开放 15 秒与 30 秒视频档位");
  }

  const built = buildH3CreateJobPayload(input.body, preset);

  if (built.normalized.prompt) {
    const moderation = await checkGenerationInput({
      userId: input.userId,
      prompt: built.normalized.prompt,
      negativePrompt: null,
    });
    if (!moderation.allowed) {
      throw new Error(moderation.message);
    }
  }

  const jobId = randomUUID();
  const clientRequestId = randomUUID();
  const { createdJob, quota } = await db.$transaction(async (tx) => {
    const nextQuota = await reserveVideoQuota(tx, input.userId, jobId, {
      siteDailyLimit: config.siteDailyLimit,
      dailyLimitPerUser: config.dailyLimitPerUser,
      maxActivePerUser: config.maxActivePerUser,
    });
    const job = await tx.h3VideoJob.create({
      data: {
        id: jobId,
        userId: input.userId,
        clientRequestId,
        modeKind: built.modeKind,
        modeName: preset.name,
        modeLabel: preset.label,
        prompt: built.normalized.prompt,
        width: built.normalized.width,
        height: built.normalized.height,
        seconds: built.normalized.seconds,
        samplerSteps: built.normalized.samplerSteps,
        interpolate: built.normalized.interpolate,
        assetSummaryJson: built.normalized.assetSummary,
        status: "submitting",
        progressText: "正在提交到 H3 队列…",
      },
    });
    return { createdJob: job, quota: nextQuota };
  });

  let upstream: H3UpstreamJob;
  try {
    ({ job: upstream } = await createH3Job(
      config.baseUrl,
      config.cardCode,
      built.payload,
      clientRequestId,
    ));
  } catch (error) {
    if (error instanceof H3ApiError && error.status >= 400 && error.status < 500) {
      // H3 明确拒单（包括 429 too_many_jobs / 403 card_exhausted / 400 参数错误），未扣卡密次数 → 原子标记失败并退回站点次数
      await db.$transaction(async (tx) => {
        const [row] = await tx.h3VideoJob.updateManyAndReturn({
          where: { id: createdJob.id, status: "submitting" },
          data: {
            status: "failed",
            errorMessage: error.message,
            finishedAt: new Date(),
          },
        });
        if (row) await releaseVideoQuotaReservation(createdJob.id, new Date(), tx);
      });
      throw error;
    }

    // 网络超时或 5xx：通过 clientRequestId 核对是否已在 H3 成功下单，避免重扣或误退
    let recovered: H3UpstreamJob | null;
    try {
      recovered = await getH3JobByRequestId(config.baseUrl, config.cardCode, clientRequestId);
    } catch {
      const [updated] = await db.h3VideoJob.updateManyAndReturn({
        where: { id: createdJob.id, status: "submitting" },
        data: { progressText: "网络波动，正在确认上游排队状态…" },
      });
      const current = updated ?? (await db.h3VideoJob.findUnique({ where: { id: createdJob.id } })) ?? createdJob;
      return {
        job: serializeH3VideoJob(current, config.r2),
        quota,
      };
    }

    if (recovered === null) {
      await db.$transaction(async (tx) => {
        const [row] = await tx.h3VideoJob.updateManyAndReturn({
          where: { id: createdJob.id, status: "submitting" },
          data: {
            status: "failed",
            errorMessage: error instanceof Error ? error.message : "提交到 H3 失败，已自动退回次数",
            finishedAt: new Date(),
          },
        });
        if (row) await releaseVideoQuotaReservation(createdJob.id, new Date(), tx);
      });
      throw error;
    }
    upstream = recovered;
  }

  const updated = await applyUpstreamSnapshot(createdJob, upstream, config);
  const finalQuota =
    updated.status === "failed" || updated.status === "cancelled"
      ? await getVideoQuota(input.userId)
      : quota;
  return { job: serializeH3VideoJob(updated, config.r2), quota: finalQuota };
}

export async function listUserH3VideoJobs(userId: string): Promise<{
  jobs: H3VideoJobDTO[];
  quota: VideoQuotaSummary;
  r2Configured: boolean;
}> {
  const config = await getH3VideoConfig();
  const rows = await db.h3VideoJob.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 40,
  });

  // 同步当前活跃、超时卡住的 persisting 或待转存 R2 的任务（最多并发 3 条，防止首屏卡顿）
  const now = Date.now();
  const toSync = rows
    .filter(
      (job) =>
        job.status === "submitting" ||
        job.status === "pending" ||
        job.status === "running" ||
        (job.status === "persisting" && now - job.updatedAt.getTime() > PERSISTING_STALE_MS) ||
        (job.status === "done" && !job.r2VideoKey && job.hasUpstreamVideo && Boolean(config.r2) && canAutoRetryPersist(job, now)),
    )
    .slice(0, 3);

  const syncedMap = new Map<string, H3VideoJob>();
  if (toSync.length > 0 && config.cardCode) {
    const synced = await Promise.all(toSync.map((job) => syncH3VideoJobRecord(job, config)));
    for (const item of synced) {
      syncedMap.set(item.id, item);
    }
  }

  const finalRows = rows.map((row) => syncedMap.get(row.id) ?? row);
  const quota = await getVideoQuota(userId);
  return {
    jobs: finalRows.map((job) => serializeH3VideoJob(job, config.r2)),
    quota,
    r2Configured: Boolean(config.r2),
  };
}

export async function getAndSyncUserH3VideoJob(
  jobId: string,
  userId: string,
  isAdmin: boolean,
  options?: { forcePersistRetry?: boolean },
): Promise<{ job: H3VideoJobDTO; quota: VideoQuotaSummary } | null> {
  const row = await db.h3VideoJob.findUnique({ where: { id: jobId } });
  if (!row) return null;
  if (row.userId !== userId && !isAdmin) return null;

  const config = await getH3VideoConfig();
  const updated = await syncH3VideoJobRecord(row, config, options);
  const quota = await getVideoQuota(userId);
  return {
    job: serializeH3VideoJob(updated, config.r2),
    quota,
  };
}

export async function cancelUserH3VideoJob(
  jobId: string,
  userId: string,
  isAdmin: boolean,
): Promise<{ job: H3VideoJobDTO; quota: VideoQuotaSummary }> {
  const row = await db.h3VideoJob.findUnique({ where: { id: jobId } });
  if (!row || (row.userId !== userId && !isAdmin)) {
    throw new Error("任务不存在");
  }
  if (row.status !== "pending") {
    throw new Error("仅排队中的任务可以取消");
  }

  const config = await getH3VideoConfig();
  if (row.h3JobId != null && config.cardCode) {
    const upstream = await cancelH3Job(config.baseUrl, config.cardCode, row.h3JobId);
    const updated = await applyUpstreamSnapshot(row, upstream, config);
    return {
      job: serializeH3VideoJob(updated, config.r2),
      quota: await getVideoQuota(userId),
    };
  }

  const updated = await db.$transaction(async (tx) => {
    const [cancelled] = await tx.h3VideoJob.updateManyAndReturn({
      where: { id: row.id, status: "pending", updatedAt: row.updatedAt },
      data: {
        status: "cancelled",
        progressText: "已取消",
        finishedAt: new Date(),
      },
    });
    if (cancelled) await releaseVideoQuotaReservation(row.id, new Date(), tx);
    return cancelled;
  });
  const current = updated ?? await db.h3VideoJob.findUnique({ where: { id: row.id } });
  if (current?.status !== "cancelled") {
    throw new Error("仅排队中的任务可以取消");
  }
  return {
    job: serializeH3VideoJob(current, config.r2),
    quota: await getVideoQuota(userId),
  };
}

export async function deleteUserH3VideoJob(
  jobId: string,
  userId: string,
  isAdmin: boolean,
): Promise<{ quota: VideoQuotaSummary }> {
  const deletedRow = await db.$transaction(async (tx) => {
    const row = await tx.h3VideoJob.findUnique({ where: { id: jobId } });
    if (!row || (row.userId !== userId && !isAdmin)) {
      throw new Error("任务不存在");
    }
    if ((ACTIVE_STATUSES as readonly string[]).includes(row.status)) {
      throw new Error("进行中或排队中的任务无法直接删除，请先取消排队或等待完成");
    }
    const deleted = await tx.h3VideoJob.deleteMany({
      where: {
        id: row.id,
        status: { notIn: [...ACTIVE_STATUSES] },
        updatedAt: row.updatedAt,
      },
    });
    if (deleted.count === 0) {
      throw new Error("任务状态正在更新，请稍后再试");
    }
    return row;
  });

  const config = await getH3VideoConfig();
  if (deletedRow.h3JobId != null && config.cardCode) {
    await deleteH3Job(config.baseUrl, config.cardCode, deletedRow.h3JobId).catch(() => undefined);
  }
  if (config.r2 && (deletedRow.r2VideoKey || deletedRow.r2PosterKey)) {
    await deleteR2Objects(config.r2, [deletedRow.r2VideoKey, deletedRow.r2PosterKey]);
  }
  return { quota: await getVideoQuota(userId) };
}
