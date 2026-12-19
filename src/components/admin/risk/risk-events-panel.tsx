"use client";

import { useEffect, useState } from "react";
import type { RiskEventRow, RiskOverviewResponse } from "@/lib/risk/contracts";
import { formatRiskTime, inputClass, riskError, riskRequest } from "./risk-ui";

const kindLabels: Record<string, string> = {
  AUTO_BAN: "自动封禁", AUTO_COOLDOWN: "自动冷却", UPSTREAM_NSFW_REJECT: "上游涉黄拒稿",
  HIGH_FAILURE_RATE: "高失败率", SHARED_IP_CLUSTER: "共享IP告警", MODERATION_BLOCK: "内容审核拦截",
  ADMIN_BAN: "人工封禁", ADMIN_UNBAN: "人工解封", ADMIN_CLEAR_COOLDOWN: "人工解除冷却",
  ADMIN_RESET_STRIKES: "人工清零计数", ADMIN_EXEMPT_ON: "加入白名单", ADMIN_EXEMPT_OFF: "移出白名单",
};
const severityLabels: Record<string, string> = { INFO: "信息", WARN: "警告", HIGH: "高风险", CRITICAL: "严重" };

export function RiskEventsPanel({ events }: { events: RiskEventRow[] }) {
  const [kind, setKind] = useState("");
  const [query, setQuery] = useState("");
  const [remoteRows, setRows] = useState(events);
  const rows = !query.trim() && !kind ? events : remoteRows;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!query.trim() && !kind) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true); setError(null);
      const params = new URLSearchParams({ q: query.trim().replace(/^#/, ""), limit: "200" });
      if (kind && kind !== "manual") params.set("kind", kind);
      const kinds = kind === "manual" ? Object.keys(kindLabels).filter((value) => value.startsWith("ADMIN_")) : [null];
      void Promise.all(kinds.map((value) => {
        const scopedParams = new URLSearchParams(params);
        if (value) scopedParams.set("kind", value);
        return riskRequest<RiskOverviewResponse>(`/api/admin/risk/overview?${scopedParams}`, { signal: controller.signal });
      }))
        .then((results) => { if (!controller.signal.aborted) setRows(results.flatMap((data) => data.events).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 200)); })
        .catch((err) => { if (!controller.signal.aborted) setError(riskError(err)); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, kind, events]);
  const visible = kind === "manual" ? rows.filter((event) => event.kind.startsWith("ADMIN_")) : rows;
  return (
    <section className="grid min-w-0 gap-4" aria-label="风控审计流水">
      <div className="flex flex-col gap-3 sm:flex-row">
        <select aria-label="事件类型" className={`${inputClass} sm:max-w-xs`} value={kind} onChange={(event) => { setKind(event.target.value); setLoading(!!event.target.value || !!query.trim()); setError(null); }}>
          <option value="">全部</option>
          {["AUTO_BAN", "AUTO_COOLDOWN", "UPSTREAM_NSFW_REJECT", "HIGH_FAILURE_RATE", "SHARED_IP_CLUSTER", "MODERATION_BLOCK"].map((value) => <option key={value} value={value}>{kindLabels[value]}</option>)}
          <option value="manual">人工解封/封禁/豁免</option>
        </select>
        <input type="search" aria-label="搜索审计用户" placeholder="按邮箱 / 昵称 / #用户编号搜索" className={inputClass} value={query} onChange={(event) => { setQuery(event.target.value); setLoading(!!kind || !!event.target.value.trim()); setError(null); }} />
      </div>
      <p className="text-xs text-[var(--ink-soft)]">按时间倒序展示最近记录，筛选最多展示 200 条。</p>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {loading ? <p role="status" className="py-8 text-center text-sm text-[var(--ink-soft)]">正在加载流水…</p> : !error && visible.length === 0 ? <p className="studio-card border-dashed p-8 text-center text-sm text-[var(--ink-soft)]">当前条件下暂无审计流水。</p> : !error && visible.map((event) => (
        <article key={event.id} className="studio-card grid min-w-0 gap-3 break-words p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${event.severity === "CRITICAL" || event.severity === "HIGH" ? "bg-rose-50 text-rose-700" : event.severity === "WARN" ? "bg-amber-50 text-amber-800" : "bg-[#efe8dc] text-[var(--ink-soft)]"}`}>{severityLabels[event.severity] || event.severity}</span>
              <h3 className="text-sm font-semibold">{kindLabels[event.kind] || event.kind}</h3>
            </div>
            <time dateTime={event.createdAt} className="text-xs text-[var(--ink-soft)]">{formatRiskTime(event.createdAt)}</time>
          </div>
          <p className="text-sm">{event.reason}</p>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-[var(--ink-soft)]">
            <span className="break-all">用户：{event.userNo !== null ? `#${event.userNo} ` : ""}{event.nickname} · {event.email}</span>
            <span className="break-all">执行者：{event.actorId ? event.actorEmail || "管理员（邮箱不可用）" : "系统自动"}</span>
          </div>
          {(event.metadata != null || event.sourceJobId) && <details className="rounded-xl border border-[var(--line)] bg-[#faf7f1] px-3">
            <summary className="min-h-11 cursor-pointer py-3 text-xs font-medium text-[#c25934]">查看证据摘要</summary>
            {event.sourceJobId && <p className="mb-2 break-all text-xs text-[var(--ink-soft)]">来源任务：{event.sourceJobId}</p>}
            {event.metadata != null && <pre className="max-h-72 overflow-y-auto pb-3 font-mono text-xs whitespace-pre-wrap break-all text-[var(--ink-soft)]">{JSON.stringify(event.metadata, null, 2)}</pre>}
          </details>}
        </article>
      ))}
    </section>
  );
}
