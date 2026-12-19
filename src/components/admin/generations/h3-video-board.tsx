"use client";

/* eslint-disable @next/next/no-img-element */

import {
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { PromptModal } from "@/components/works/prompt-modal";
import { cn } from "@/lib/utils";
import { useAdminToast } from "../hooks/use-admin-toast";
import { AdminConfirmDialog, AdminModal } from "../ui/admin-modal";

export type H3VideoAdminJob = {
  assetSummaryJson: unknown;
  createdAt: Date | string;
  errorMessage: string | null;
  finishedAt: Date | string | null;
  h3JobId: string | null;
  hasUpstreamPoster: boolean;
  hasUpstreamVideo: boolean;
  height: number | null;
  id: string;
  modeKind: string;
  modeLabel: string;
  modeName: string;
  persistError: string | null;
  progressText: string;
  prompt: string;
  r2PosterKey: string | null;
  r2VideoKey: string | null;
  seconds: number | null;
  startedAt: Date | string | null;
  status: string;
  storageBackend: string;
  user: {
    email: string;
    nickname: string | null;
  };
  userId: string;
  width: number | null;
};

type H3VideoBoardProps = {
  jobs: H3VideoAdminJob[];
  view: "card" | "list";
};

const H3_ACTIVE_STATUSES = new Set([
  "submitting",
  "pending",
  "queued",
  "running",
  "persisting",
]);

function isH3ActiveStatus(status: string) {
  return H3_ACTIVE_STATUSES.has(status);
}

function getUserDisplayName(user: H3VideoAdminJob["user"] | null | undefined) {
  return user?.nickname?.trim() || user?.email || "未知用户";
}

function getH3StatusBadge(status: string): {
  className: string;
  label: string;
} {
  switch (status) {
    case "done":
      return {
        className: "border-emerald-200 bg-emerald-50 text-emerald-800",
        label: "已完成",
      };
    case "persisting":
      return {
        className: "border-sky-200 bg-sky-50 text-sky-800",
        label: "归档 R2 中",
      };
    case "pending":
    case "queued":
      return {
        className: "border-sky-200 bg-sky-50 text-sky-800",
        label: "排队中",
      };
    case "submitting":
    case "running":
      return {
        className: "border-sky-200 bg-sky-50 text-sky-800",
        label: "生成中",
      };
    case "cancelled":
      return {
        className: "border-stone-300 bg-stone-100 text-stone-700",
        label: "已取消",
      };
    case "failed":
      return {
        className: "border-rose-200 bg-rose-50 text-rose-700",
        label: "已失败",
      };
    default:
      return {
        className: "border-[var(--line)] bg-[#faf7f1] text-[var(--ink-soft)]",
        label: status || "未知",
      };
  }
}

function getStorageBadge(job: H3VideoAdminJob): {
  className: string;
  label: string;
} {
  if (job.storageBackend === "r2" && job.r2VideoKey) {
    return {
      className: "border-teal-200 bg-teal-50 text-teal-800",
      label: "R2 已归档",
    };
  }
  if (job.storageBackend === "expired") {
    return {
      className: "border-amber-300 bg-amber-50 text-amber-800",
      label: "上游已过期",
    };
  }
  if (job.persistError) {
    return {
      className: "border-amber-300 bg-amber-50 text-amber-800",
      label: "归档异常",
    };
  }
  return {
    className: "border-[var(--line)] bg-[#faf7f1] text-[var(--ink-soft)]",
    label: "仅上游",
  };
}

function hasPlayableVideo(job: H3VideoAdminJob) {
  if (job.storageBackend === "r2") return Boolean(job.r2VideoKey);
  if (job.storageBackend === "expired") return false;
  return (
    (job.status === "done" || job.status === "persisting") &&
    job.hasUpstreamVideo &&
    Boolean(job.h3JobId)
  );
}

function hasPosterPreview(job: H3VideoAdminJob) {
  if (job.storageBackend === "r2") return Boolean(job.r2PosterKey);
  if (job.storageBackend === "expired") return false;
  return (
    (job.status === "done" || job.status === "persisting") &&
    job.hasUpstreamPoster &&
    Boolean(job.h3JobId)
  );
}

function canSyncJob(job: H3VideoAdminJob) {
  if (isH3ActiveStatus(job.status)) return true;
  if (
    job.status === "done" &&
    job.storageBackend !== "r2" &&
    job.storageBackend !== "expired" &&
    job.hasUpstreamVideo &&
    Boolean(job.h3JobId)
  ) {
    return true;
  }
  return false;
}

function buildMediaUrl(
  jobId: string,
  kind: "video" | "poster",
  download = false,
) {
  const qs = new URLSearchParams({ kind });
  if (download) qs.set("download", "1");
  return `/api/video/jobs/${encodeURIComponent(jobId)}/media?${qs.toString()}`;
}

function formatDateTime(value: Date | string) {
  return new Intl.DateTimeFormat("zh-CN", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

function formatDuration(job: H3VideoAdminJob) {
  if (!job.finishedAt) return null;
  const start = new Date(job.startedAt ?? job.createdAt).getTime();
  const end = new Date(job.finishedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null;
  }
  const totalSec = Math.round((end - start) / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function formatAssetSummary(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const images = typeof obj.images === "number" ? obj.images : 0;
  const refVideos = typeof obj.refVideos === "number" ? obj.refVideos : 0;
  const refAudios = typeof obj.refAudios === "number" ? obj.refAudios : 0;
  const hasSourceVideo = Boolean(obj.hasSourceVideo);
  const parts: string[] = [];
  if (images > 0) parts.push(`图 ${images}`);
  if (refVideos > 0) parts.push(`参视 ${refVideos}`);
  if (refAudios > 0) parts.push(`音 ${refAudios}`);
  if (hasSourceVideo) parts.push("源视频");
  return parts.length > 0 ? parts.join(" · ") : null;
}

function formatSpec(job: H3VideoAdminJob) {
  const parts: string[] = [];
  if (job.width && job.height) parts.push(`${job.width}×${job.height}`);
  if (job.seconds) parts.push(`${job.seconds}s`);
  return parts.join(" · ");
}

function getMissingMediaText(job: H3VideoAdminJob) {
  if (isH3ActiveStatus(job.status)) {
    return job.progressText || (job.status === "persisting" ? "归档 R2 中" : "生成中");
  }
  if (job.storageBackend === "expired") return "上游已过期";
  if (job.status === "failed") return "已失败";
  if (job.status === "cancelled") return "已取消";
  return "暂无成片";
}

function H3VideoThumbnail({
  compact = false,
  failedPoster,
  job,
  onPlay,
  onPosterError,
}: {
  compact?: boolean;
  failedPoster: boolean;
  job: H3VideoAdminJob;
  onPlay: () => void;
  onPosterError: () => void;
}) {
  const playable = hasPlayableVideo(job);
  const showPoster = !failedPoster && hasPosterPreview(job);
  const sizeClass = compact
    ? "size-14 rounded-lg"
    : "mx-auto size-32 rounded-xl xl:mx-0 xl:size-36";

  if (!playable) {
    return (
      <div
        className={cn(
          "flex shrink-0 items-center justify-center border border-[var(--line)] bg-[#faf7f1] px-2 text-center text-xs text-[var(--ink-soft)]",
          sizeClass,
        )}
      >
        <span className="line-clamp-2">{getMissingMediaText(job)}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onPlay}
      className={cn(
        "group relative flex shrink-0 flex-col items-center justify-center gap-1 overflow-hidden border border-violet-200 bg-violet-50 text-violet-700 transition hover:border-violet-400",
        sizeClass,
      )}
      aria-label={`播放 H3 视频 ${job.id}`}
      title="点击播放视频"
    >
      {showPoster ? (
        <>
          <img
            src={buildMediaUrl(job.id, "poster")}
            alt="H3 视频封面"
            loading="lazy"
            decoding="async"
            onError={onPosterError}
            className="size-full object-cover transition duration-300 group-hover:scale-[1.04]"
          />
          <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition group-hover:bg-black/35">
            <span className="inline-flex size-8 items-center justify-center rounded-full bg-white/90 text-[#292524] shadow-sm">
              <Play className="ml-0.5 size-4 fill-current" aria-hidden />
            </span>
          </span>
        </>
      ) : (
        <>
          <Film className={compact ? "size-5" : "size-7"} aria-hidden />
          {!compact ? <span className="text-xs font-medium">播放视频</span> : null}
        </>
      )}
    </button>
  );
}

export function H3VideoBoard({ jobs, view }: H3VideoBoardProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const [, startTransition] = useTransition();
  const [previewJob, setPreviewJob] = useState<H3VideoAdminJob | null>(null);
  const [videoPlaybackError, setVideoPlaybackError] = useState(false);
  const [promptJob, setPromptJob] = useState<H3VideoAdminJob | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<H3VideoAdminJob | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [failedPosterIds, setFailedPosterIds] = useState<Set<string>>(
    () => new Set(),
  );

  function markPosterFailed(jobId: string) {
    setFailedPosterIds((current) => {
      if (current.has(jobId)) return current;
      const next = new Set(current);
      next.add(jobId);
      return next;
    });
  }

  function openPreview(job: H3VideoAdminJob) {
    setVideoPlaybackError(false);
    setPreviewJob(job);
  }

  async function handleCopyVideoUrl(job: H3VideoAdminJob) {
    if (!hasPlayableVideo(job)) return;
    const relative = buildMediaUrl(job.id, "video");
    const fullUrl =
      typeof window !== "undefined"
        ? new URL(relative, window.location.origin).toString()
        : relative;
    try {
      await navigator.clipboard.writeText(fullUrl);
      toast.success("视频地址已复制");
    } catch {
      toast.error("复制失败", "浏览器拒绝写入剪贴板");
    }
  }

  async function handleSyncJob(job: H3VideoAdminJob) {
    if (syncingId) return;
    setSyncingId(job.id);
    try {
      const response = await fetch(
        `/api/video/jobs/${encodeURIComponent(job.id)}?force=1`,
      );
      const json = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        toast.error("同步 H3 状态失败", json.error || "请稍后再试");
        return;
      }
      toast.success("已同步最新状态");
      startTransition(() => router.refresh());
    } finally {
      setSyncingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleteError(null);
    setDeleting(true);
    try {
      const response = await fetch(
        `/api/video/jobs/${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" },
      );
      const json = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setDeleteError(json.error || "删除失败，请稍后再试");
        return;
      }
      toast.success("H3 视频记录已删除");
      setDeleteTarget(null);
      startTransition(() => router.refresh());
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      {view === "list" ? (
        <div className="studio-card overflow-hidden">
          <div className="border-b border-[var(--line)] bg-[#faf7f1] px-4 py-3 text-xs text-[var(--ink-soft)] sm:text-sm">
            本页共{" "}
            <span className="font-mono font-semibold text-[var(--ink)]">
              {jobs.length}
            </span>{" "}
            条 H3 视频记录
          </div>

          {/* Mobile cards */}
          <div className="divide-y divide-[var(--line)]/70 lg:hidden">
            {jobs.map((job) => {
              const statusBadge = getH3StatusBadge(job.status);
              const storageBadge = getStorageBadge(job);
              const playable = hasPlayableVideo(job);
              const syncable = canSyncJob(job);
              const deletable = !isH3ActiveStatus(job.status);
              const spec = formatSpec(job);
              const assets = formatAssetSummary(job.assetSummaryJson);
              return (
                <article key={job.id} className="bg-white p-4">
                  <div className="flex items-start gap-3">
                    <H3VideoThumbnail
                      compact
                      job={job}
                      failedPoster={failedPosterIds.has(job.id)}
                      onPosterError={() => markPosterFailed(job.id)}
                      onPlay={() => openPreview(job)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-semibold text-[var(--ink)]">
                          {getUserDisplayName(job.user)}
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--ink-soft)]">
                          {formatDateTime(job.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--ink-soft)]">
                        {job.prompt || "（无提示词）"}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 font-medium",
                            statusBadge.className,
                          )}
                        >
                          {statusBadge.label}
                        </span>
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 font-medium",
                            storageBadge.className,
                          )}
                        >
                          {storageBadge.label}
                        </span>
                        {spec ? (
                          <span className="rounded-full border border-[var(--line)] bg-[#faf7f1] px-2 py-0.5 text-[var(--ink-soft)]">
                            {spec}
                          </span>
                        ) : null}
                        {assets ? (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">
                            {assets}
                          </span>
                        ) : null}
                      </div>
                      {job.errorMessage || job.persistError ? (
                        <p className="mt-1.5 line-clamp-2 text-[11px] text-rose-600">
                          {job.errorMessage || `R2 归档异常：${job.persistError}`}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--line)]/60 pt-2.5">
                    <span className="max-w-[45%] truncate rounded-md bg-[#f4ede1] px-2 py-1 font-mono text-[11px] text-[var(--ink-soft)]">
                      {job.modeLabel || job.modeName}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {syncable ? (
                        <button
                          type="button"
                          disabled={syncingId === job.id}
                          onClick={() => void handleSyncJob(job)}
                          aria-label={`同步 H3 状态 ${job.id}`}
                          title="同步上游状态 / 重试 R2 归档"
                          className="inline-flex size-8 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 disabled:opacity-50"
                        >
                          {syncingId === job.id ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden />
                          ) : (
                            <RefreshCw className="size-4" aria-hidden />
                          )}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setPromptJob(job)}
                        aria-label="完整提示词"
                        title="完整提示词"
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-[var(--line)] bg-white text-[var(--ink-soft)] hover:text-[#c85a32]"
                      >
                        <FileText className="size-4" aria-hidden />
                      </button>
                      <button
                        type="button"
                        disabled={!playable}
                        onClick={() => void handleCopyVideoUrl(job)}
                        aria-label="复制视频地址"
                        title="复制视频地址"
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-[var(--line)] bg-white text-[var(--ink-soft)] disabled:opacity-35"
                      >
                        <Copy className="size-4" aria-hidden />
                      </button>
                      {playable ? (
                        <a
                          href={buildMediaUrl(job.id, "video", true)}
                          aria-label="下载视频"
                          title="下载 MP4"
                          className="inline-flex size-8 items-center justify-center rounded-lg border border-[var(--line)] bg-white text-[var(--ink-soft)] hover:text-[#c85a32]"
                        >
                          <Download className="size-4" aria-hidden />
                        </a>
                      ) : null}
                      <button
                        type="button"
                        disabled={!deletable}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(job);
                        }}
                        aria-label={`删除 H3 记录 ${job.id}`}
                        title={deletable ? "删除记录" : "进行中任务暂不可删除"}
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 disabled:opacity-35"
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[1140px] text-left text-sm">
              <thead className="border-b border-[var(--line)] text-xs text-[var(--ink-soft)]">
                <tr>
                  <th className="px-4 py-3.5 font-medium">成片预览</th>
                  <th className="px-3 py-3.5 font-medium">用户 / 提示词 / 任务 ID</th>
                  <th className="px-3 py-3.5 font-medium">状态与存储</th>
                  <th className="px-3 py-3.5 font-medium">预设与规格</th>
                  <th className="px-3 py-3.5 font-medium">参考素材</th>
                  <th className="px-3 py-3.5 font-medium">创建时间</th>
                  <th className="px-4 py-3.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]/70">
                {jobs.map((job) => {
                  const statusBadge = getH3StatusBadge(job.status);
                  const storageBadge = getStorageBadge(job);
                  const playable = hasPlayableVideo(job);
                  const syncable = canSyncJob(job);
                  const deletable = !isH3ActiveStatus(job.status);
                  const spec = formatSpec(job);
                  const assets = formatAssetSummary(job.assetSummaryJson);
                  const duration = formatDuration(job);
                  return (
                    <tr
                      key={job.id}
                      className="bg-white transition-colors hover:bg-[#faf6ee]/80"
                    >
                      <td className="px-4 py-3.5 align-middle">
                        <H3VideoThumbnail
                          compact
                          job={job}
                          failedPoster={failedPosterIds.has(job.id)}
                          onPosterError={() => markPosterFailed(job.id)}
                          onPlay={() => openPreview(job)}
                        />
                      </td>
                      <td className="max-w-[380px] px-3 py-3.5 align-middle">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className="max-w-[200px] truncate font-semibold text-[var(--ink)]"
                            title={
                              job.user.nickname?.trim()
                                ? `${job.user.nickname} / ${job.user.email}`
                                : job.user.email
                            }
                          >
                            {getUserDisplayName(job.user)}
                          </span>
                          <span className="truncate font-mono text-[11px] text-[var(--ink-soft)]">
                            {job.h3JobId ? `H3 #${job.h3JobId}` : job.id}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--ink)]">
                          {job.prompt || "（无提示词）"}
                        </p>
                        {job.errorMessage ? (
                          <p className="mt-1 line-clamp-1 text-[11px] text-rose-600">
                            错误：{job.errorMessage}
                          </p>
                        ) : job.persistError ? (
                          <p className="mt-1 line-clamp-1 text-[11px] text-amber-700">
                            归档失败：{job.persistError}
                          </p>
                        ) : job.progressText && job.status !== "done" ? (
                          <p className="mt-1 line-clamp-1 text-[11px] text-sky-700">
                            进度：{job.progressText}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-3.5 align-middle">
                        <div className="flex flex-col items-start gap-1.5">
                          <span
                            className={cn(
                              "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                              statusBadge.className,
                            )}
                          >
                            {statusBadge.label}
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                              storageBadge.className,
                            )}
                          >
                            <HardDrive className="size-3" aria-hidden />
                            {storageBadge.label}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-3.5 align-middle">
                        <div className="text-xs font-medium text-[var(--ink)]">
                          {job.modeLabel || job.modeName}
                        </div>
                        {spec ? (
                          <div className="mt-0.5 font-mono text-[11px] text-[var(--ink-soft)]">
                            {spec}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-3.5 align-middle text-xs text-[var(--ink-soft)]">
                        {assets ? (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                            {assets}
                          </span>
                        ) : (
                          <span>纯文本</span>
                        )}
                      </td>
                      <td className="px-3 py-3.5 align-middle text-xs whitespace-nowrap text-[var(--ink-soft)]">
                        <div>{formatDateTime(job.createdAt)}</div>
                        {duration ? (
                          <div className="mt-0.5 font-mono text-[11px]">
                            耗时 {duration}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5 text-right align-middle">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {playable ? (
                            <button
                              type="button"
                              onClick={() => openPreview(job)}
                              className="inline-flex size-8 items-center justify-center rounded-lg border border-violet-200 bg-violet-50 text-violet-700 transition hover:bg-violet-100"
                              title="播放视频"
                              aria-label={`播放 H3 视频 ${job.id}`}
                            >
                              <Play className="size-4" aria-hidden />
                            </button>
                          ) : null}
                          {syncable ? (
                            <button
                              type="button"
                              disabled={syncingId === job.id}
                              onClick={() => void handleSyncJob(job)}
                              className="inline-flex size-8 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 transition hover:bg-sky-100 disabled:opacity-50"
                              title="同步上游状态 / 重试 R2 归档"
                              aria-label={`同步 H3 状态 ${job.id}`}
                            >
                              {syncingId === job.id ? (
                                <Loader2 className="size-4 animate-spin" aria-hidden />
                              ) : (
                                <RefreshCw className="size-4" aria-hidden />
                              )}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setPromptJob(job)}
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32]"
                            title="完整提示词"
                            aria-label="完整提示词"
                          >
                            <FileText className="size-4" aria-hidden />
                          </button>
                          <button
                            type="button"
                            disabled={!playable}
                            onClick={() => void handleCopyVideoUrl(job)}
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32] disabled:cursor-not-allowed disabled:opacity-35"
                            title="复制视频地址"
                            aria-label="复制视频地址"
                          >
                            <Copy className="size-4" aria-hidden />
                          </button>
                          {playable ? (
                            <a
                              href={buildMediaUrl(job.id, "video", true)}
                              className="inline-flex size-8 items-center justify-center rounded-lg border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32]"
                              title="下载 MP4"
                              aria-label="下载视频"
                            >
                              <Download className="size-4" aria-hidden />
                            </a>
                          ) : null}
                          <button
                            type="button"
                            disabled={!deletable}
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(job);
                            }}
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-35"
                            title={deletable ? "删除记录" : "进行中任务暂不可删除"}
                            aria-label={`删除 H3 记录 ${job.id}`}
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {jobs.map((job) => {
            const statusBadge = getH3StatusBadge(job.status);
            const storageBadge = getStorageBadge(job);
            const playable = hasPlayableVideo(job);
            const syncable = canSyncJob(job);
            const deletable = !isH3ActiveStatus(job.status);
            const spec = formatSpec(job);
            const assets = formatAssetSummary(job.assetSummaryJson);
            const duration = formatDuration(job);

            return (
              <article
                key={job.id}
                className="studio-card flex flex-col gap-4 p-5 xl:flex-row"
              >
                <H3VideoThumbnail
                  job={job}
                  failedPoster={failedPosterIds.has(job.id)}
                  onPosterError={() => markPosterFailed(job.id)}
                  onPlay={() => openPreview(job)}
                />

                <div className="flex min-w-0 flex-1 flex-col justify-between">
                  <div>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span
                        className="max-w-[180px] truncate font-semibold text-[var(--ink)]"
                        title={
                          job.user.nickname?.trim()
                            ? `${job.user.nickname} / ${job.user.email}`
                            : job.user.email
                        }
                      >
                        {getUserDisplayName(job.user)}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                            statusBadge.className,
                          )}
                        >
                          {statusBadge.label}
                        </span>
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                            storageBadge.className,
                          )}
                        >
                          {storageBadge.label}
                        </span>
                        {assets ? (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800">
                            {assets}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <p className="line-clamp-3 text-sm leading-relaxed text-[var(--ink)]">
                      {job.prompt || "（无提示词）"}
                    </p>

                    {job.errorMessage ? (
                      <p className="mt-1.5 line-clamp-2 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-xs text-rose-700">
                        {job.errorMessage}
                      </p>
                    ) : job.persistError ? (
                      <p className="mt-1.5 line-clamp-2 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-xs text-amber-800">
                        R2 归档异常：{job.persistError}
                      </p>
                    ) : job.progressText && job.status !== "done" ? (
                      <p className="mt-1.5 line-clamp-1 rounded-lg border border-sky-200 bg-sky-50/70 px-2.5 py-1 text-xs text-sky-700">
                        {job.progressText}
                      </p>
                    ) : null}

                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--ink-soft)]">
                      <span>{formatDateTime(job.createdAt)}</span>
                      {duration ? <span className="font-mono">耗时 {duration}</span> : null}
                      {job.h3JobId ? (
                        <span className="font-mono">H3 #{job.h3JobId}</span>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)]/60 pt-3">
                    <div className="flex items-center gap-1.5">
                      {playable ? (
                        <button
                          type="button"
                          onClick={() => openPreview(job)}
                          className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700 transition hover:bg-violet-100"
                        >
                          <Play className="size-3.5" aria-hidden />
                          播放
                        </button>
                      ) : null}
                      {syncable ? (
                        <button
                          type="button"
                          disabled={syncingId === job.id}
                          onClick={() => void handleSyncJob(job)}
                          aria-label={`同步 H3 状态 ${job.id}`}
                          title="同步上游状态 / 重试 R2 归档"
                          className="inline-flex size-7 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 transition hover:bg-sky-100 disabled:opacity-50"
                        >
                          {syncingId === job.id ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden />
                          ) : (
                            <RefreshCw className="size-3.5" aria-hidden />
                          )}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setPromptJob(job)}
                        className="rounded-lg border border-[var(--line)] bg-white px-2.5 py-1 text-xs font-medium text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32]"
                      >
                        提示词
                      </button>
                      <button
                        type="button"
                        disabled={!playable}
                        onClick={() => void handleCopyVideoUrl(job)}
                        aria-label="复制视频地址"
                        title="复制视频地址"
                        className="inline-flex size-7 items-center justify-center rounded-lg border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:text-[#c85a32] disabled:opacity-35"
                      >
                        <Copy className="size-3.5" aria-hidden />
                      </button>
                      {playable ? (
                        <a
                          href={buildMediaUrl(job.id, "video", true)}
                          aria-label="下载视频"
                          title="下载 MP4"
                          className="inline-flex size-7 items-center justify-center rounded-lg border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:text-[#c85a32]"
                        >
                          <Download className="size-3.5" aria-hidden />
                        </a>
                      ) : null}
                      <button
                        type="button"
                        disabled={!deletable}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(job);
                        }}
                        aria-label={`删除 H3 记录 ${job.id}`}
                        title={deletable ? "删除记录" : "进行中任务暂不可删除"}
                        className="inline-flex size-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 transition hover:bg-rose-100 disabled:opacity-35"
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs">
                      <span
                        className="max-w-[160px] truncate rounded bg-[#f4ede1] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-soft)]"
                        title={job.modeLabel || job.modeName}
                      >
                        {job.modeLabel || job.modeName}
                      </span>
                      {spec ? (
                        <span className="font-mono text-[11px] text-[var(--ink-soft)]">
                          {spec}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {previewJob ? (
        <AdminModal
          open
          onClose={() => setPreviewJob(null)}
          size="lg"
          eyebrow="H3 VIDEO PREVIEW"
          title={`${getUserDisplayName(previewJob.user)} · ${previewJob.modeLabel || previewJob.modeName}`}
        >
          <div className="grid gap-3">
            {videoPlaybackError ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                视频加载失败：如果该任务未归档到 R2，上游临时文件可能已超过 3 天保留期。可点击「新窗口打开」查看具体返回或先尝试同步状态。
              </div>
            ) : (
              <video
                src={buildMediaUrl(previewJob.id, "video")}
                controls
                autoPlay
                playsInline
                onError={() => setVideoPlaybackError(true)}
                className="max-h-[68vh] w-full rounded-xl bg-black"
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-soft)]">
              <div className="flex flex-wrap items-center gap-2">
                {formatSpec(previewJob) ? (
                  <span className="rounded bg-[#f4ede1] px-2 py-0.5 font-mono">
                    {formatSpec(previewJob)}
                  </span>
                ) : null}
                {previewJob.h3JobId ? (
                  <span className="font-mono">H3 #{previewJob.h3JobId}</span>
                ) : null}
                <span>{getStorageBadge(previewJob).label}</span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={buildMediaUrl(previewJob.id, "video")}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 font-medium text-[var(--ink)] hover:border-[#c85a32] hover:text-[#c85a32]"
                >
                  <ExternalLink className="size-3.5" aria-hidden />
                  新窗口打开
                </a>
                <a
                  href={buildMediaUrl(previewJob.id, "video", true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#c25934] px-3 py-1.5 font-semibold text-white hover:bg-[#ad4c2a]"
                >
                  <Download className="size-3.5" aria-hidden />
                  下载 MP4
                </a>
              </div>
            </div>
            {previewJob.prompt ? (
              <div className="max-h-36 overflow-y-auto rounded-xl border border-[var(--line)] bg-[#faf7f1] p-3 text-xs leading-relaxed whitespace-pre-wrap text-[var(--ink)]">
                {previewJob.prompt}
              </div>
            ) : null}
          </div>
        </AdminModal>
      ) : null}

      {promptJob ? (
        <PromptModal
          prompt={promptJob.prompt || "（无提示词）"}
          negativePrompt={null}
          onClose={() => setPromptJob(null)}
        />
      ) : null}

      <AdminConfirmDialog
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
        busy={deleting}
        tone="danger"
        title="删除此条 H3 视频记录"
        description="删除后将永久移除数据库记录，并同步清理关联的 R2 成片与封面（操作不可恢复）。"
        confirmLabel={deleting ? "删除中…" : "确认删除"}
        error={deleteError}
      />
    </>
  );
}
