"use client";

import { RotateCcw, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  buildH3GenerationsFilterUrl,
  type H3StatusFilter,
  type H3StorageFilter,
} from "./filter-url";

type H3VideoSearchBarProps = {
  initialValue: string;
  status?: H3StatusFilter;
  storage?: H3StorageFilter;
  view: "card" | "list";
};

export function H3VideoSearchBar({
  initialValue,
  status = "",
  storage = "",
  view,
}: H3VideoSearchBarProps) {
  const router = useRouter();
  const [value, setValue] = useState(initialValue);

  const hasAnyFilter = Boolean(value || status || storage);

  function pushNext(overrides: {
    q?: string;
    status?: string;
    storage?: string;
  }) {
    router.push(
      buildH3GenerationsFilterUrl({
        q: overrides.q ?? value,
        status: overrides.status ?? status,
        storage: overrides.storage ?? storage,
        view,
      }),
    );
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    pushNext({ q: value.trim() });
  }

  function handleClear() {
    setValue("");
    pushNext({ q: "" });
  }

  return (
    <form onSubmit={handleSubmit} className="studio-card grid gap-3 p-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[var(--ink-soft)]"
            aria-hidden
          />
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="搜索用户昵称、邮箱、任务 ID、H3 任务号、提示词或预设…"
            className="w-full rounded-xl border border-[var(--admin-line)] bg-white py-2.5 pr-9 pl-10 text-sm outline-none"
          />
          {value ? (
            <button
              type="button"
              onClick={handleClear}
              className="absolute top-1/2 right-3 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-[var(--ink-soft)] hover:bg-black/5 hover:text-[var(--ink)]"
              title="清空搜索"
              aria-label="清空搜索"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
        <button
          type="submit"
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#c25934] px-5 py-2.5 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#ad4c2a]"
        >
          <Search className="size-4" aria-hidden />
          搜索
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)]/60 pt-3 text-xs">
        <label className="inline-flex items-center gap-1.5">
          <span className="text-[var(--ink-soft)]">状态</span>
          <select
            value={status}
            aria-label="按 H3 视频状态筛选"
            onChange={(e) => pushNext({ status: e.target.value })}
            className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] outline-none"
          >
            <option value="">全部状态</option>
            <option value="done">已完成</option>
            <option value="active">生成中 / 排队中 / 归档中</option>
            <option value="failed">已失败</option>
            <option value="cancelled">已取消</option>
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5">
          <span className="text-[var(--ink-soft)]">存储状态</span>
          <select
            value={storage}
            aria-label="按 H3 视频存储状态筛选"
            onChange={(e) => pushNext({ storage: e.target.value })}
            className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] outline-none"
          >
            <option value="">全部存储</option>
            <option value="r2">R2 已归档</option>
            <option value="upstream">仅上游链接</option>
            <option value="expired">上游已过期</option>
            <option value="persist_error">R2 归档异常</option>
          </select>
        </label>

        {hasAnyFilter ? (
          <button
            type="button"
            onClick={() => {
              setValue("");
              router.push(buildH3GenerationsFilterUrl({ view }));
            }}
            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[#faf7f1] px-2.5 py-1.5 text-xs font-medium text-[var(--ink-soft)] transition hover:text-[#c85a32]"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            重置筛选
          </button>
        ) : null}
      </div>
    </form>
  );
}
