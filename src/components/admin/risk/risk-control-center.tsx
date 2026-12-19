"use client";

import { useState } from "react";
import { Activity, ScrollText, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";
import type { RiskOverviewResponse, RiskSweepResult } from "@/lib/risk/contracts";
import { useAdminToast } from "../hooks/use-admin-toast";
import { AdminTabs } from "../ui/admin-tabs";
import { RiskUsersPanel } from "./risk-users-panel";
import { RiskPolicyPanel } from "./risk-policy-panel";
import { RiskEventsPanel } from "./risk-events-panel";
import { buttonClass, primaryClass, riskError, riskRequest } from "./risk-ui";

export function RiskControlCenter({ initialData, adminId }: { initialData: RiskOverviewResponse; adminId: string }) {
  const [data, setData] = useState(initialData);
  const [view, setView] = useState("users");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useAdminToast();
  async function refresh() {
    const overview = await riskRequest<RiskOverviewResponse>("/api/admin/risk/overview");
    setData(overview);
  }
  async function run(sweep: boolean) {
    setBusy(true); setError(null);
    try {
      if (sweep) {
        const result = await riskRequest<RiskSweepResult>("/api/admin/risk/sweep", { method: "POST" });
        toast.success("风控巡检已完成", `巡检 ${result.evaluatedUsers} 人 · 警告 ${result.warnedUsers} · 冷却 ${result.cooledDownUsers} · 封禁 ${result.bannedUsers} · 共享 IP 告警 ${result.sharedIpAlerts}`);
      }
      await refresh();
    } catch (err) { const message = riskError(err); setError(message); toast.error("风控数据更新失败", message); }
    finally { setBusy(false); }
  }
  const stats = data.stats;
  return (
    <div className="grid min-w-0 gap-5 text-[var(--ink)]">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="风控概览">
        {[
          ["封禁账号", stats.bannedUsers, `其中自动封禁 ${stats.autoBannedUsers} 人`],
          ["当前冷却中", stats.activeCooldownUsers, "冷却结束后自动恢复"],
          ["风控白名单", stats.exemptUsers, "免于自动风控处置"],
          ["近 24h 自动处置", stats.autoActions24h, `上游涉黄拒稿 ${stats.nsfwRejects24h} 次`],
        ].map(([label, value, hint]) => (
          <article key={label} className="studio-card p-5">
            <h2 className="text-sm text-[var(--ink-soft)]">{label}</h2>
            <p className="my-2 text-3xl font-semibold tabular-nums">{value}</p>
            <p className="text-xs text-[var(--ink-soft)]">{hint}</p>
          </article>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-5">
        <div className="flex items-center gap-2 text-sm">
          <ShieldCheck className="size-4 shrink-0 text-[#c25934]" aria-hidden />
          <span>{!data.policy.isEnabled ? "风控引擎已停用" : data.policy.autoActionEnabled ? "风控引擎运行中 · 自动处置" : "风控引擎运行中 · 仅记录观察"}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={buttonClass} disabled={busy} onClick={() => void run(false)}>刷新数据</button>
          <button className={primaryClass} disabled={busy} onClick={() => void run(true)}>
            <Activity className="size-4" aria-hidden />{busy ? "正在更新…" : "立即执行风控巡检"}
          </button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}（若操作已成功，可刷新数据重试）</p>}
      <AdminTabs ariaLabel="风控工作区" layoutId="risk-workspace-tabs" value={view} onChange={setView}
        options={[
          { value: "users", label: "受控与高风险用户", icon: Users },
          { value: "policy", label: "自动风控策略", icon: SlidersHorizontal },
          { value: "events", label: "风控审计流水", icon: ScrollText },
        ]} />
      {view === "users" && <RiskUsersPanel users={data.users} adminId={adminId} onRefresh={refresh} />}
      {view === "policy" && <RiskPolicyPanel policy={data.policy} onSaved={(policy) => setData((current) => ({ ...current, policy }))} />}
      {view === "events" && <RiskEventsPanel events={data.events} />}
    </div>
  );
}
