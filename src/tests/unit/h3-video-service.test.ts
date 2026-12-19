// @vitest-environment node
import type { H3VideoJob } from "@prisma/client";
import { after } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { H3_DEFAULT_PRESETS, type VideoQuotaSummary } from "@/lib/h3-video/catalog";
import {
  assertSafeH3TransferUrl,
  cancelH3Job,
  createH3Job,
  deleteH3Job,
  downloadH3MediaBuffer,
  fetchH3Presets,
  getH3Job,
  getH3JobByRequestId,
  H3ApiError,
  H3_MAX_VIDEO_DOWNLOAD_BYTES,
  normalizeH3JobId,
  openH3MediaStream,
  resolveH3MediaLocation,
  type H3UpstreamJob,
} from "@/lib/h3-video/client";
import { getH3VideoConfig, type ResolvedH3VideoConfig } from "@/lib/h3-video/config";
import { getVideoQuota, releaseVideoQuotaReservation, reserveVideoQuota } from "@/lib/h3-video/quota";
import { deleteR2Objects, persistH3MediaStreamToR2 } from "@/lib/h3-video/r2-storage";
import {
  cancelUserH3VideoJob,
  deleteUserH3VideoJob,
  getAndSyncUserH3VideoJob,
  listUserH3VideoJobs,
  serializeH3VideoJob,
  submitH3VideoJob,
  syncH3VideoJobRecord,
} from "@/lib/h3-video/service";

const { jobs, transaction } = vi.hoisted(() => ({
  jobs: {
    create: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    updateManyAndReturn: vi.fn(),
  },
  transaction: vi.fn(),
}));
const tx = {
  h3VideoJob: {
    create: jobs.create,
    findUnique: jobs.findUnique,
    deleteMany: jobs.deleteMany,
    updateManyAndReturn: vi.fn(),
  },
};

vi.mock("next/server", () => ({ after: vi.fn() }));
const riskGate = vi.hoisted(() => ({ user: vi.fn(), state: vi.fn() }));

vi.mock("@/lib/db", () => ({ db: {
    user: { findUnique: riskGate.user }, userRiskState: { findUnique: riskGate.state }, h3VideoJob: jobs, $transaction: transaction } }));
vi.mock("@/lib/moderation/check", () => ({ checkGenerationInput: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/h3-video/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/client")>(),
  cancelH3Job: vi.fn(),
  createH3Job: vi.fn(),
  deleteH3Job: vi.fn(),
  downloadH3MediaBuffer: vi.fn(),
  fetchH3Presets: vi.fn(),
  getH3Job: vi.fn(),
  getH3JobByRequestId: vi.fn(),
  openH3MediaStream: vi.fn(),
}));
vi.mock("@/lib/h3-video/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/config")>(),
  getH3VideoConfig: vi.fn(),
}));
vi.mock("@/lib/h3-video/quota", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/quota")>(),
  getVideoQuota: vi.fn(),
  releaseVideoQuotaReservation: vi.fn(),
  reserveVideoQuota: vi.fn(),
}));
vi.mock("@/lib/h3-video/r2-storage", () => ({ deleteR2Objects: vi.fn(), persistH3MediaStreamToR2: vi.fn() }));

const r2 = {
  endpoint: "https://r2.example.test",
  bucket: "h3",
  publicBaseUrl: "https://media.example.test/",
  accessKeyId: "test-access-key",
  secretAccessKey: "test-secret-key",
  source: "db" as const,
};
const config: ResolvedH3VideoConfig = {
  enabled: true,
  baseUrl: "https://h3.example.test",
  cardCode: "test-card",
  siteDailyLimit: 0,
  dailyLimitPerUser: 2,
  maxActivePerUser: 1,
  r2,
  promptAssistEnabled: false,
  promptAssist: null,
  updatedAt: null,
};
const quota: VideoQuotaSummary = {
  dateKey: "2026-11-28",
  dailyLimit: 2,
  dailyUsed: 1,
  dailyRemaining: 1,
  siteDailyLimit: 0,
  siteDailyUsed: 1,
  siteDailyRemaining: null,
  permanentRemaining: 0,
  totalRemaining: 1,
  activeCount: 1,
  maxActive: 1,
};

function makeJob(overrides: Partial<H3VideoJob> = {}): H3VideoJob {
  return {
    id: "job-1",
    userId: "owner",
    clientRequestId: "request-1",
    h3JobId: "jd9yj3zfbjn9",
    modeKind: "preset",
    modeName: "standard",
    modeLabel: "15 秒横屏",
    prompt: "测试画面",
    width: 1344,
    height: 768,
    seconds: 15,
    samplerSteps: null,
    interpolate: null,
    assetSummaryJson: null,
    status: "done",
    progressText: "已完成",
    errorMessage: null,
    hasUpstreamVideo: true,
    hasUpstreamPoster: true,
    storageBackend: "upstream",
    r2VideoKey: null,
    r2VideoUrl: null,
    r2PosterKey: null,
    r2PosterUrl: null,
    persistError: null,
    startedAt: null,
    finishedAt: null,
    createdAt: new Date("2026-11-28T05:00:00Z"),
    updatedAt: new Date(),
    ...overrides,
  };
}

const storedMedia = {
  r2VideoKey: "h3/owner/job-1.mp4",
  r2VideoUrl: "https://old.example.test/job-1.mp4",
  r2PosterKey: "h3/owner/job-1.webp",
  r2PosterUrl: "https://old.example.test/job-1.webp",
};
const upstreamJob: H3UpstreamJob = {
  id: "jd9yj3zfbjn9",
  status: "done",
  preset: "standard",
  workflow_id: "",
  prompt: "测试画面",
  width: 1344,
  height: 768,
  seconds: 15,
  sampler_steps: null,
  interpolate: null,
  progress: "",
  error: "",
  has_video: true,
  has_poster: true,
  created_at: "",
  started_at: "",
  finished_at: "",
  client_request_id: "request-1",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getH3VideoConfig).mockResolvedValue(config);
  vi.mocked(getVideoQuota).mockResolvedValue(quota);
  jobs.updateMany.mockResolvedValue({ count: 1 });
  jobs.deleteMany.mockResolvedValue({ count: 1 });
  jobs.update.mockImplementation(async ({ data }) => makeJob(data));
  transaction.mockImplementation(async (callback) => callback(tx));
});

afterEach(() => vi.restoreAllMocks());

describe("H3 video risk enforcement", () => {
  it("blocks cooldown before upstream calls or quota reservation", async () => {
    riskGate.state.mockResolvedValue({ cooldownUntil: new Date(Date.now() + 60_000) });
    await expect(submitH3VideoJob({ userId: "owner", isAdmin: false, body: {} as never })).rejects.toMatchObject({ code: "USER_RISK_COOLDOWN", status: 429 });
    expect(reserveVideoQuota).not.toHaveBeenCalled(); expect(createH3Job).not.toHaveBeenCalled(); expect(getH3VideoConfig).not.toHaveBeenCalled();
  });
  it("blocks bans before reserving quota", async () => {
    riskGate.user.mockResolvedValue({ bannedAt: new Date() });
    await expect(submitH3VideoJob({ userId: "owner", isAdmin: false, body: {} as never })).rejects.toMatchObject({ code: "USER_BANNED", status: 403 });
    expect(reserveVideoQuota).not.toHaveBeenCalled(); expect(transaction).not.toHaveBeenCalled();
  });
});

describe("H3 video job serialization", () => {
  it("uses the current R2 config instead of a stale database URL", () => {
    const job = makeJob({ storageBackend: "r2", ...storedMedia });
    expect(serializeH3VideoJob(job, r2)).toMatchObject({
      videoUrl: "https://media.example.test/h3/owner/job-1.mp4",
      posterUrl: "https://media.example.test/h3/owner/job-1.webp",
    });
    for (const privateConfig of [{ ...r2, publicBaseUrl: "" }, null]) {
      expect(serializeH3VideoJob(job, privateConfig)).toMatchObject({
        videoUrl: "/api/video/jobs/job-1/media?kind=video",
        posterUrl: "/api/video/jobs/job-1/media?kind=poster",
      });
    }
    expect(serializeH3VideoJob(job)).toMatchObject({
      videoUrl: storedMedia.r2VideoUrl,
      posterUrl: storedMedia.r2PosterUrl,
    });
  });

  it("exposes upstream media during persistence but not after expiration", () => {
    const job = makeJob({ status: "persisting" });
    expect(serializeH3VideoJob(job, r2)).toMatchObject({
      hasVideo: true,
      hasPoster: true,
      videoUrl: "/api/video/jobs/job-1/media?kind=video",
      downloadUrl: "/api/video/jobs/job-1/media?kind=video&download=1",
    });
    expect(serializeH3VideoJob({ ...job, storageBackend: "expired" }, r2)).toMatchObject({
      hasVideo: false,
      hasPoster: false,
    });
  });
});

describe("H3 video job persistence", () => {
  it("claims and returns the playable job before streaming video to R2 in the after callback", async () => {
    const job = makeJob();
    const bytes = Uint8Array.of(1, 2, 3);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const poster = { buffer: Buffer.from("poster"), contentType: "image/webp" };
    vi.mocked(openH3MediaStream).mockResolvedValue({ stream, contentType: "video/mp4", contentLength: 3 });
    vi.mocked(downloadH3MediaBuffer).mockResolvedValue(poster);
    vi.mocked(persistH3MediaStreamToR2).mockImplementation(async (_config, input) => {
      const reader = input.videoStream.getReader();
      await expect(reader.read()).resolves.toEqual({ done: false, value: bytes });
      await expect(reader.read()).resolves.toMatchObject({ done: true });
      reader.releaseLock();
      return storedMedia;
    });

    const claimed = await syncH3VideoJobRecord(job, config);
    expect(claimed).toMatchObject({ status: "persisting", progressText: "正在后台转存到云端永久存储…" });
    expect(jobs.updateMany).toHaveBeenCalledWith({
      where: { id: job.id, r2VideoKey: null, status: { in: ["pending", "running", "done"] } },
      data: { status: "persisting", progressText: claimed.progressText },
    });
    expect(persistH3MediaStreamToR2).not.toHaveBeenCalled();
    expect(jobs.update).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);

    const work = vi.mocked(after).mock.calls[0][0];
    if (typeof work !== "function") throw new Error("Expected a deferred after callback");
    await work();
    expect(openH3MediaStream).toHaveBeenCalledWith(config.baseUrl, config.cardCode, job.h3JobId, "video");
    expect(downloadH3MediaBuffer).toHaveBeenCalledExactlyOnceWith(config.baseUrl, config.cardCode, job.h3JobId, "poster");
    expect(persistH3MediaStreamToR2).toHaveBeenCalledWith(r2, {
      userId: job.userId,
      jobId: job.id,
      videoStream: stream,
      videoContentType: "video/mp4",
      videoMaxBytes: H3_MAX_VIDEO_DOWNLOAD_BYTES,
      posterBytes: poster.buffer,
      posterContentType: poster.contentType,
    });
    expect(jobs.updateMany).toHaveBeenCalledWith({
      where: { id: job.id, status: "persisting" },
      data: { status: "done", progressText: "已完成（已持久保存）", storageBackend: "r2", persistError: null, ...storedMedia },
    });
  });

  it("cleans up uploaded R2 objects when persistence completes after the job was removed", async () => {
    const job = makeJob();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1));
        controller.close();
      },
    });
    vi.mocked(openH3MediaStream).mockResolvedValue({ stream, contentType: "video/mp4", contentLength: 1 });
    vi.mocked(downloadH3MediaBuffer).mockResolvedValue({ buffer: Buffer.from("p"), contentType: "image/webp" });
    vi.mocked(persistH3MediaStreamToR2).mockResolvedValue(storedMedia);
    jobs.updateMany
      .mockResolvedValueOnce({ count: 1 }) // claim persisting
      .mockResolvedValueOnce({ count: 0 }); // job deleted before finish

    await syncH3VideoJobRecord(job, config);
    const work = vi.mocked(after).mock.calls[0][0];
    if (typeof work !== "function") throw new Error("Expected after callback");
    await work();

    expect(deleteR2Objects).toHaveBeenCalledWith(r2, [storedMedia.r2VideoKey, storedMedia.r2PosterKey]);
  });

  it("recovers stale persisting jobs (>10m) during listUserH3VideoJobs", async () => {
    const stalePersisting = makeJob({
      status: "persisting",
      updatedAt: new Date(Date.now() - 11 * 60 * 1000),
    });
    const resetDone = { ...stalePersisting, status: "done", updatedAt: new Date() };
    jobs.findMany.mockResolvedValue([stalePersisting]);
    jobs.updateManyAndReturn.mockResolvedValue([resetDone]);
    jobs.updateMany.mockResolvedValue({ count: 1 });

    const listed = await listUserH3VideoJobs(stalePersisting.userId);
    expect(jobs.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: stalePersisting.id, status: "persisting", updatedAt: stalePersisting.updatedAt },
      data: { status: "done" },
    });
    expect(listed.jobs[0]).toMatchObject({ id: stalePersisting.id, status: "persisting" });
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("returns the current job without scheduling when a concurrent request claims it first", async () => {
    const job = makeJob();
    const alreadyClaimed = { ...job, status: "persisting" };
    jobs.updateMany.mockResolvedValue({ count: 0 });
    jobs.findUnique.mockResolvedValue(alreadyClaimed);

    await expect(syncH3VideoJobRecord(job, config)).resolves.toBe(alreadyClaimed);
    expect(after).not.toHaveBeenCalled();
  });

  it("does not overwrite an existing claim with a stale upstream snapshot", async () => {
    const running = makeJob({ status: "running" });
    const alreadyClaimed = makeJob({ status: "persisting" });
    vi.mocked(getH3Job).mockResolvedValue(upstreamJob);
    jobs.updateManyAndReturn.mockResolvedValue([]);
    jobs.findUnique.mockResolvedValue(alreadyClaimed);

    await expect(syncH3VideoJobRecord(running, config)).resolves.toBe(alreadyClaimed);
    expect(jobs.updateManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: running.id, status: "running", updatedAt: running.updatedAt },
    }));
    expect(after).not.toHaveBeenCalled();
  });

  it("falls back to upstream media on background failure outside a request context", async () => {
    const job = makeJob({ hasUpstreamPoster: false });
    const uploadError = "x".repeat(320);
    vi.mocked(after).mockImplementation(() => { throw new Error("No request context"); });
    vi.mocked(openH3MediaStream).mockResolvedValue({ stream: new ReadableStream(), contentType: "video/mp4", contentLength: null });
    vi.mocked(persistH3MediaStreamToR2).mockRejectedValue(new Error(uploadError));

    await expect(syncH3VideoJobRecord(job, config)).resolves.toMatchObject({ status: "persisting" });
    await vi.waitFor(() => expect(jobs.updateMany).toHaveBeenCalledWith({
      where: { id: job.id, status: "persisting" },
      data: { status: "done", progressText: "已完成", storageBackend: "upstream", persistError: uploadError.slice(0, 300) },
    }));
    expect(downloadH3MediaBuffer).not.toHaveBeenCalled();
  });

  it("skips automatic retries until five minutes after the failure", async () => {
    const job = makeJob({ persistError: "Temporary R2 failure" });
    const now = vi.spyOn(Date, "now").mockReturnValue(job.updatedAt.getTime() + 299_999);
    jobs.findMany.mockResolvedValue([job]);

    await expect(syncH3VideoJobRecord(job, config)).resolves.toBe(job);
    await expect(listUserH3VideoJobs(job.userId)).resolves.toMatchObject({ jobs: [{ status: "done", hasVideo: true }] });
    expect(jobs.updateMany).not.toHaveBeenCalled();
    expect(getH3Job).not.toHaveBeenCalled();

    now.mockReturnValue(job.updatedAt.getTime() + 300_000);
    await expect(listUserH3VideoJobs(job.userId)).resolves.toMatchObject({ jobs: [{ status: "persisting" }] });
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("allows an explicit retry within the cooldown and returns the caller's quota", async () => {
    const job = makeJob({ persistError: "Temporary R2 failure" });
    jobs.findUnique.mockResolvedValue(job);

    await expect(getAndSyncUserH3VideoJob(job.id, "admin", true, { forcePersistRetry: true })).resolves.toMatchObject({
      job: { status: "persisting" }, quota,
    });
    expect(after).toHaveBeenCalledTimes(1);
    expect(getVideoQuota).toHaveBeenCalledWith("admin");
  });
});

describe("H3 video quota and job mutations", () => {
  it.each(["pending", "submitting", "running", "persisting"])("rejects deletion of %s jobs without refunding quota", async (status) => {
    const job = makeJob({ status });
    jobs.findUnique.mockResolvedValue(job);

    await expect(deleteUserH3VideoJob(job.id, job.userId, false)).rejects.toThrow("无法直接删除");
    expect(jobs.delete).not.toHaveBeenCalled();
    expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
  });

  it("deletes a completed job atomically without refunding it and returns the caller's quota", async () => {
    const job = makeJob();
    jobs.findUnique.mockResolvedValue(job);
    vi.mocked(deleteH3Job).mockResolvedValue(undefined);

    await expect(deleteUserH3VideoJob(job.id, "admin", true)).resolves.toEqual({ quota });
    expect(jobs.deleteMany).toHaveBeenCalledWith({
      where: {
        id: job.id,
        status: { notIn: ["submitting", "pending", "running", "persisting"] },
        updatedAt: job.updatedAt,
      },
    });
    expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
    expect(getVideoQuota).toHaveBeenCalledWith("admin");
  });

  it("aborts deletion without touching upstream or R2 when a concurrent state transition wins", async () => {
    const job = makeJob({ status: "done" });
    jobs.findUnique.mockResolvedValue(job);
    jobs.deleteMany.mockResolvedValue({ count: 0 });

    await expect(deleteUserH3VideoJob(job.id, job.userId, false)).rejects.toThrow("状态正在更新");
    expect(deleteH3Job).not.toHaveBeenCalled();
    expect(deleteR2Objects).not.toHaveBeenCalled();
  });

  it("cancels a queued job and refunds its reservation but returns the caller's quota", async () => {
    const job = makeJob({ status: "pending" });
    jobs.findUnique.mockResolvedValue(job);
    tx.h3VideoJob.updateManyAndReturn.mockResolvedValue([{ ...job, status: "cancelled" }]);
    vi.mocked(cancelH3Job).mockResolvedValue({ ...upstreamJob, status: "cancelled" });

    await expect(cancelUserH3VideoJob(job.id, "admin", true)).resolves.toMatchObject({ job: { status: "cancelled" }, quota });
    expect(releaseVideoQuotaReservation).toHaveBeenCalledExactlyOnceWith(job.id, expect.any(Date), tx);
    expect(getVideoQuota).toHaveBeenCalledWith("admin");
  });

  describe.each([
    {
      cause: "an upstream failure",
      job: () => makeJob({ status: "running" }),
      mockUpstream: () => vi.mocked(getH3Job).mockResolvedValue({ ...upstreamJob, status: "failed" }),
    },
    {
      cause: "a submission timeout",
      job: () => makeJob({ status: "submitting", h3JobId: null, createdAt: new Date(Date.now() - 91_000) }),
      mockUpstream: () => vi.mocked(getH3JobByRequestId).mockResolvedValue(null),
    },
    {
      cause: "an upstream 404",
      job: () => makeJob({ status: "running" }),
      mockUpstream: () => vi.mocked(getH3Job).mockRejectedValue(new H3ApiError(404, "not_found", "Not Found")),
    },
  ])("synchronizing $cause", ({ job: makeStaleJob, mockUpstream }) => {
    it("updates and refunds in the same transaction", async () => {
      const job = makeStaleJob();
      const failed = { ...job, status: "failed" };
      mockUpstream();
      tx.h3VideoJob.updateManyAndReturn.mockResolvedValue([failed]);
      transaction.mockImplementationOnce(async (callback) => {
        const result = await callback(tx);
        expect(releaseVideoQuotaReservation).toHaveBeenCalledExactlyOnceWith(job.id, expect.any(Date), tx);
        return result;
      });

      await expect(syncH3VideoJobRecord(job, config)).resolves.toBe(failed);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(tx.h3VideoJob.updateManyAndReturn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        where: { id: job.id, status: job.status, updatedAt: job.updatedAt },
        data: expect.objectContaining({ status: "failed" }),
      }));
      expect(jobs.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it("returns the newer row without refunding when the CAS loses", async () => {
      const job = makeStaleJob();
      const newer = makeJob({ status: "done", updatedAt: new Date(job.updatedAt.getTime() + 1) });
      mockUpstream();
      tx.h3VideoJob.updateManyAndReturn.mockResolvedValue([]);
      jobs.findUnique.mockResolvedValue(newer);

      await expect(syncH3VideoJobRecord(job, config)).resolves.toBe(newer);
      expect(tx.h3VideoJob.updateManyAndReturn).toHaveBeenCalledTimes(1);
      expect(jobs.findUnique).toHaveBeenCalledExactlyOnceWith({ where: { id: job.id } });
      expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
    });
  });

  it("expires media on a completed job after an upstream 404 without refunding it", async () => {
    const job = makeJob({ hasUpstreamVideo: false });
    const expired = { ...job, storageBackend: "expired", hasUpstreamPoster: false };
    vi.mocked(getH3Job).mockRejectedValue(new H3ApiError(404, "not_found", "Not Found"));
    tx.h3VideoJob.updateManyAndReturn.mockResolvedValue([expired]);

    await expect(syncH3VideoJobRecord(job, config)).resolves.toBe(expired);
    expect(tx.h3VideoJob.updateManyAndReturn).toHaveBeenCalledExactlyOnceWith({
      where: { id: job.id, status: "done", updatedAt: job.updatedAt },
      data: { storageBackend: "expired", hasUpstreamVideo: false, hasUpstreamPoster: false },
    });
    expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
  });

  it("cancels and refunds a locally queued job in the same transaction", async () => {
    const job = makeJob({ status: "pending", h3JobId: null });
    jobs.findUnique.mockResolvedValue(job);
    tx.h3VideoJob.updateManyAndReturn.mockResolvedValue([{ ...job, status: "cancelled" }]);

    await expect(cancelUserH3VideoJob(job.id, job.userId, false)).resolves.toMatchObject({ job: { status: "cancelled" }, quota });
    expect(tx.h3VideoJob.updateManyAndReturn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: { id: job.id, status: "pending", updatedAt: job.updatedAt },
    }));
    expect(releaseVideoQuotaReservation).toHaveBeenCalledExactlyOnceWith(job.id, expect.any(Date), tx);
  });

  it.each(["cancelled", "running"])("preserves a concurrently %s job when local cancellation loses the CAS", async (status) => {
    const job = makeJob({ status: "pending", h3JobId: null });
    jobs.findUnique.mockResolvedValueOnce(job).mockResolvedValueOnce(makeJob({ status }));
    tx.h3VideoJob.updateManyAndReturn.mockResolvedValue([]);

    const result = cancelUserH3VideoJob(job.id, job.userId, false);
    if (status === "cancelled") {
      await expect(result).resolves.toMatchObject({ job: { status }, quota });
    } else {
      await expect(result).rejects.toThrow("仅排队中的任务可以取消");
    }
    expect(jobs.findUnique).toHaveBeenCalledTimes(2);
    expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
  });

  describe("after a transient submission failure", () => {
    const submissionError = new TypeError("upstream connection reset");
    const input = { userId: "owner", isAdmin: false, body: { modeName: "standard", prompt: "测试画面" } };
    const submittingJob = makeJob({ status: "submitting", h3JobId: null, hasUpstreamVideo: false, hasUpstreamPoster: false });

    beforeEach(() => {
      vi.mocked(fetchH3Presets).mockResolvedValue({ presets: H3_DEFAULT_PRESETS, source: "fallback" });
      vi.mocked(reserveVideoQuota).mockResolvedValue(quota);
      vi.mocked(createH3Job).mockRejectedValue(submissionError);
      jobs.create.mockResolvedValue(submittingJob);
      jobs.update.mockImplementation(async ({ data }) => ({ ...submittingJob, ...data }));
    });

    it("keeps the reservation and submitting status if the recovery lookup also fails", async () => {
      vi.mocked(getH3JobByRequestId).mockRejectedValue(new TypeError("network unreachable"));
      const progressText = "网络波动，正在确认上游排队状态…";
      jobs.updateManyAndReturn.mockResolvedValue([{ ...submittingJob, progressText }]);

      await expect(submitH3VideoJob(input)).resolves.toMatchObject({ job: { status: "submitting", progressText }, quota });
      expect(jobs.updateManyAndReturn).toHaveBeenCalledExactlyOnceWith({
        where: { id: submittingJob.id, status: "submitting" },
        data: { progressText },
      });
      expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
    });

    it("atomically refunds and rethrows only after the lookup confirms a 404", async () => {
      vi.mocked(getH3JobByRequestId).mockResolvedValue(null);
      tx.h3VideoJob.updateManyAndReturn.mockResolvedValue([{ ...submittingJob, status: "failed" }]);

      await expect(submitH3VideoJob(input)).rejects.toBe(submissionError);
      expect(tx.h3VideoJob.updateManyAndReturn).toHaveBeenCalledWith({
        where: { id: submittingJob.id, status: "submitting" },
        data: { status: "failed", errorMessage: submissionError.message, finishedAt: expect.any(Date) },
      });
      expect(releaseVideoQuotaReservation).toHaveBeenCalledExactlyOnceWith(submittingJob.id, expect.any(Date), tx);
    });

    it("applies a recovered string-ID job without refunding the reservation", async () => {
      const recovered = { ...upstreamJob, id: "jd9yj3zfbjn9", status: "pending" as const, has_video: false, has_poster: false };
      vi.mocked(getH3JobByRequestId).mockResolvedValue(recovered);
      jobs.updateManyAndReturn.mockImplementation(async ({ data }) => [{ ...submittingJob, ...data }]);

      await expect(submitH3VideoJob(input)).resolves.toMatchObject({ job: { status: "pending", h3JobId: "jd9yj3zfbjn9" }, quota });
      expect(releaseVideoQuotaReservation).not.toHaveBeenCalled();
    });

    it("atomically fails and refunds a submitting job stuck beyond 24h when upstream keeps erroring", async () => {
      const ancient = makeJob({
        status: "submitting",
        h3JobId: null,
        createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      });
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.mocked(getH3JobByRequestId).mockRejectedValue(new H3ApiError(502, "bad_gateway", "Upstream 502"));
      tx.h3VideoJob.updateManyAndReturn.mockResolvedValue([{ ...ancient, status: "failed" }]);

      const result = await syncH3VideoJobRecord(ancient, config);
      expect(result.status).toBe("failed");
      expect(releaseVideoQuotaReservation).toHaveBeenCalledExactlyOnceWith(ancient.id, expect.any(Date), tx);
    });
  });
});

describe("H3 video client ID normalization, URL safety, and media ranges", () => {
  it("normalizes both string and legacy integer upstream job IDs and rejects unsafe IDs", () => {
    expect(normalizeH3JobId("jd9yj3zfbjn9")).toBe("jd9yj3zfbjn9");
    expect(normalizeH3JobId(42)).toBe("42");
    expect(() => normalizeH3JobId("../admin")).toThrow("任务标识格式无效");
    expect(() => normalizeH3JobId("")).toThrow("任务标识格式无效");
  });

  it("blocks private/non-HTTP redirect targets while allowing public HTTPS and same-origin URLs", () => {
    expect(assertSafeH3TransferUrl("https://cdn.example.com/v.mp4", "https://h3.example.test")).toBe(
      "https://cdn.example.com/v.mp4",
    );
    expect(assertSafeH3TransferUrl("/api/v1/file.mp4", "http://127.0.0.1:8080")).toBe(
      "http://127.0.0.1:8080/api/v1/file.mp4",
    );
    expect(() => assertSafeH3TransferUrl("http://169.254.169.254/latest/meta-data", "https://h3.example.test")).toThrow();
    expect(() => assertSafeH3TransferUrl("http://127.0.0.1:6379/", "https://h3.example.test")).toThrow();
    expect(() => assertSafeH3TransferUrl("javascript:alert(1)", "https://h3.example.test")).toThrow();
  });

  it("returns the upstream 416 and its Content-Range for the media route", async () => {
    const response = new Response(null, { status: 416, headers: { "Content-Range": "bytes */1000" } });
    const fetchMedia = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

    await expect(resolveH3MediaLocation(config.baseUrl, config.cardCode, "jd9yj3zfbjn9", "video", true, {
      range: "bytes=1000-",
    })).resolves.toEqual({ response });
    expect(fetchMedia).toHaveBeenCalledWith(
      "https://h3.example.test/api/v1/jobs/jd9yj3zfbjn9/video?download=1",
      expect.objectContaining({
        headers: expect.objectContaining({ Range: "bytes=1000-" }),
      }),
    );
  });
});
