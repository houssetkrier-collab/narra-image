"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Ban,
  BookOpen,
  Cloud,
  Download,
  Film,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";

import type { H3VideoJobDTO } from "@/lib/h3-video/catalog";

type H3StageProps = {
  job: H3VideoJobDTO | null;
  busy: boolean;
  r2Configured: boolean;
  onRefresh: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onReuse: () => void;
  onOpenGuide?: () => void;
};

function H3VideoPlayer({
  initialSrc,
  latestSrc,
  posterUrl,
}: {
  initialSrc: string;
  latestSrc: string;
  posterUrl: string | null;
}) {
  // Keep src stable while background R2 persistence finishes so active playback isn't reset; fall back to latestSrc on error.
  const [src, setSrc] = useState(initialSrc);

  return (
    <video
      src={src}
      poster={posterUrl ?? undefined}
      controls
      playsInline
      onError={() => {
        if (src !== latestSrc) {
          setSrc(latestSrc);
        }
      }}
      className="max-h-[58vh] w-full rounded-2xl border-[6px] border-white bg-black shadow-[0_18px_40px_rgba(84,52,29,0.18)]"
    />
  );
}

export function H3Stage({
  job,
  busy,
  r2Configured,
  onRefresh,
  onCancel,
  onDelete,
  onReuse,
  onOpenGuide,
}: H3StageProps) {
  if (!job) {
    return (
      <div className="flex min-h-[18rem] flex-1 items-center justify-center p-8">
        <div className="flex max-w-md flex-col items-center gap-3 text-center text-[var(--ink-soft)]">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-white/80 text-[var(--accent)] shadow-sm">
            <Film className="size-7" />
          </span>
          <h2 className="text-base font-semibold text-[var(--ink)]">MiniMax H3 视频工坊</h2>
          <p className="text-xs leading-relaxed">
            精选 15 秒高清（768P）与 30 秒完整短片（横/竖屏），支持最多 9 张参考图与参考音视频、原生声音与中文对白，单次消耗 1 次独立视频额度。
          </p>
          {onOpenGuide ? (
            <button
              type="button"
              onClick={onOpenGuide}
              className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[#e3c3a1] bg-white/90 px-4 py-1.5 text-xs font-semibold text-[var(--accent)] shadow-2xs transition hover:border-[var(--accent)] hover:bg-[#fff3e4]"
            >
              <BookOpen className="size-3.5" />
              写词教程（请走模板，别直接写大白话）
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const isActive =
    job.status === "submitting" ||
    job.status === "pending" ||
    job.status === "running" ||
    job.status === "persisting";
  const canPreviewWhilePersisting = job.status === "persisting" && Boolean(job.videoUrl);

  return (
    <div className="flex min-h-[20rem] flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-5 md:p-8">
      <div className="flex w-full max-w-3xl flex-col items-center">
        {/* 元信息徽章栏 */}
        <div className="mb-3 flex flex-wrap items-center justify-center gap-2 text-[11px] text-[var(--ink-soft)]">
          <span className="rounded-full border border-[var(--line)] bg-white/85 px-2.5 py-0.5 font-semibold text-[var(--ink)]">
            {job.modeLabel}
          </span>
          {job.seconds ? (
            <span className="rounded-full bg-white/75 px-2.5 py-0.5 font-mono">
              {job.seconds}s
            </span>
          ) : null}
          {job.width && job.height ? (
            <span className="rounded-full bg-white/75 px-2.5 py-0.5 font-mono">
              {job.width}×{job.height}
            </span>
          ) : null}
          {job.h3JobId ? (
            <span className="rounded-full bg-white/75 px-2.5 py-0.5 font-mono">
              H3 #{job.h3JobId}
            </span>
          ) : null}
          {job.status === "done" ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
                job.storageBackend === "r2"
                  ? "bg-emerald-100 text-emerald-800"
                  : job.storageBackend === "expired"
                    ? "bg-stone-200 text-stone-600"
                    : "bg-amber-100 text-amber-800"
              }`}
            >
              <Cloud className="size-3" />
              {job.storageBackend === "r2"
                ? "R2 永久保存"
                : job.storageBackend === "expired"
                  ? "云端已过期"
                  : "云端暂存 3 天（建议下载）"}
            </span>
          ) : null}
        </div>

        {/* 进行中 / 排队中 / 转存中 */}
        {isActive && !canPreviewWhilePersisting ? (
          <div className="flex aspect-video w-full flex-col items-center justify-center gap-4 rounded-2xl border border-[var(--line)] bg-[#1f1915] px-6 text-center text-white/90 shadow-lg">
            <Loader2 className="size-10 animate-spin text-[#e58b52]" />
            <div>
              <p className="text-sm font-semibold">
                {job.status === "persisting"
                  ? "出片完成，正在转存到 Cloudflare R2…"
                  : job.status === "running"
                    ? "H3 正在渲染生成视频…"
                    : job.status === "pending"
                      ? "已在 H3 队列排队中…"
                      : "正在提交到 H3…"}
              </p>
              {job.progressText ? (
                <p className="mt-1.5 font-mono text-xs text-amber-200/90">{job.progressText}</p>
              ) : null}
            </div>
            <p className="max-w-md text-xs text-white/55">
              长视频和高峰期排队可能需要数分钟，你可以放心切换页面或关闭浏览器，后台会自动追踪状态；失败或取消将自动退回本次视频额度。
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={onRefresh}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-white/20 disabled:opacity-50"
              >
                <RefreshCw className="size-3.5" /> 立即刷新状态
              </button>
              {job.status === "pending" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onCancel}
                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/40 bg-rose-500/20 px-4 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/35 disabled:opacity-50"
                >
                  <Ban className="size-3.5" /> 取消排队并退回次数
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* 失败 / 已取消 */}
        {job.status === "failed" || job.status === "cancelled" ? (
          <div className="flex aspect-video w-full flex-col items-center justify-center gap-3.5 rounded-2xl border border-rose-200 bg-rose-50/75 px-6 text-center">
            <AlertTriangle className="size-10 text-rose-500" />
            <p className="text-sm font-semibold text-rose-800">
              {job.status === "cancelled"
                ? "任务已取消（视频次数已自动退回）"
                : job.errorMessage || "视频生成失败（视频次数已自动退回）"}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onReuse}
                className="inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
              >
                <RotateCcw className="size-3.5" /> 复用参数重新生成
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onDelete}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white px-3.5 py-2 text-xs font-medium text-[var(--ink-soft)] transition hover:text-rose-600"
              >
                <Trash2 className="size-3.5" /> 删除记录
              </button>
            </div>
          </div>
        ) : null}

        {/* 已完成 */}
        {job.status === "done" || canPreviewWhilePersisting ? (
          job.videoUrl ? (
            <>
              {canPreviewWhilePersisting ? (
                <div className="mb-3 flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1 text-xs text-amber-900">
                  <p role="status" className="flex items-start gap-2">
                    <Loader2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 motion-safe:animate-spin" />
                    <span>出片完成，正在后台转存到 Cloudflare R2（当前已可抢先预览与下载）</span>
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onRefresh}
                    className="inline-flex min-h-11 shrink-0 items-center px-2 font-semibold underline hover:text-amber-950 disabled:opacity-50"
                  >
                    刷新状态
                  </button>
                </div>
              ) : null}
              <H3VideoPlayer
                key={job.id}
                initialSrc={job.videoUrl}
                latestSrc={job.videoUrl}
                posterUrl={job.posterUrl}
              />
              {job.status === "done" && job.persistError && r2Configured ? (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
                  <span>转存 R2 暂未成功：{job.persistError}</span>
                  <button
                    type="button"
                    onClick={onRefresh}
                    className="font-semibold underline hover:text-amber-950"
                  >
                    重试转存
                  </button>
                </div>
              ) : null}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                {job.downloadUrl ? (
                  <a
                    href={job.downloadUrl}
                    download
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#5a4a3b] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--accent)]"
                  >
                    <Download className="size-3.5" /> 下载 MP4
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={onReuse}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white px-4 py-2 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <RotateCcw className="size-3.5" /> 同参数再来一条
                </button>
                <button
                  type="button"
                  disabled={busy || job.status === "persisting"}
                  onClick={onDelete}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white px-3.5 py-2 text-xs font-medium text-[var(--ink-soft)] transition hover:border-rose-200 hover:text-rose-600 disabled:opacity-50"
                >
                  <Trash2 className="size-3.5" /> 删除
                </button>
              </div>
            </>
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-2xl border border-[var(--line)] bg-white/75 px-6 text-center text-sm text-[var(--ink-soft)]">
              <p>该视频在 H3 云端已超过 3 天保留期且未转存 R2，无法继续播放。</p>
              <button
                type="button"
                onClick={onReuse}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#5a4a3b] px-4 py-2 text-xs font-semibold text-white"
              >
                <RotateCcw className="size-3.5" /> 用相同参数重新生成
              </button>
            </div>
          )
        ) : null}

        {job.prompt ? (
          <p className="mt-4 max-w-2xl text-center text-xs leading-relaxed text-[var(--ink-soft)]">
            {job.prompt}
          </p>
        ) : null}
      </div>
    </div>
  );
}
