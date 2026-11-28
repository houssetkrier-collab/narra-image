"use client";

/* eslint-disable @next/next/no-img-element */
import { Ban, CheckCircle2, Cloud, Film, Loader2, XCircle } from "lucide-react";

import type { H3VideoJobDTO } from "@/lib/h3-video/catalog";

type H3HistoryRailProps = {
  jobs: H3VideoJobDTO[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

export function H3HistoryRail({ jobs, selectedId, onSelect }: H3HistoryRailProps) {
  if (jobs.length === 0) {
    return (
      <div className="flex h-24 shrink-0 items-center justify-center border-t border-[var(--line)]/60 bg-[#f6efe6]/85 text-xs text-[var(--ink-soft)]/75">
        生成的 H3 历史视频会展示在这里
      </div>
    );
  }

  return (
    <div className="shrink-0 border-t border-[var(--line)]/60 bg-[#f6efe6]/85 px-4 py-3 backdrop-blur-md">
      <div className="premium-scrollbar flex gap-3 overflow-x-auto pb-1">
        {jobs.map((job) => {
          const isSelected = job.id === selectedId;
          const isActive =
            job.status === "submitting" ||
            job.status === "pending" ||
            job.status === "running" ||
            job.status === "persisting";
          return (
            <button
              key={job.id}
              type="button"
              onClick={() => onSelect(job.id)}
              title={job.prompt || job.modeLabel}
              className={`relative h-16 w-28 shrink-0 overflow-hidden rounded-xl border-2 bg-[#2a221c] text-left transition ${
                isSelected
                  ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/25"
                  : "border-transparent hover:border-[var(--line)]"
              }`}
            >
              {job.posterUrl ? (
                <img
                  src={job.posterUrl}
                  alt={job.modeLabel}
                  className="size-full object-cover"
                  loading="lazy"
                />
              ) : (
                <div className="flex size-full flex-col items-center justify-center gap-0.5 px-1.5 text-white/75">
                  <Film className="size-4 opacity-70" />
                  <span className="max-w-full truncate text-[10px]">{job.modeLabel}</span>
                </div>
              )}

              <span className="absolute left-1 top-1 rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-medium text-white">
                {job.seconds ? `${job.seconds}s` : job.modeLabel.slice(0, 4)}
              </span>

              {job.storageBackend === "r2" ? (
                <span
                  title="已保存至 Cloudflare R2"
                  className="absolute right-1 top-1 rounded-full bg-emerald-600/90 p-0.5 text-white"
                >
                  <Cloud className="size-2.5" />
                </span>
              ) : null}

              <span className="absolute bottom-1 right-1 rounded-full bg-black/50 p-0.5">
                {job.status === "done" && <CheckCircle2 className="size-3.5 text-emerald-400" />}
                {isActive && <Loader2 className="size-3.5 animate-spin text-amber-300" />}
                {job.status === "failed" && <XCircle className="size-3.5 text-rose-400" />}
                {job.status === "cancelled" && <Ban className="size-3.5 text-stone-300" />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
