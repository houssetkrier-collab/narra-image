"use client";

import { useEffect, useState } from "react";
import type { AdminUserRiskAction, RiskOverviewResponse, RiskOverviewUserRow } from "@/lib/risk/contracts";
import { useAdminToast } from "../hooks/use-admin-toast";
import { AdminConfirmDialog } from "../ui/admin-modal";
import { buttonClass, formatRiskTime, inputClass, riskError, riskRequest } from "./risk-ui";

const filters = [["", "全部"], ["banned", "已封禁"], ["cooldown", "冷却中"], ["exempt", "白名单"], ["risky", "高风险"]] as const;
type Target = { row: RiskOverviewUserRow; action: AdminUserRiskAction; label: string };

export function RiskUsersPanel({ users, adminId, onRefresh }: { users: RiskOverviewUserRow[]; adminId: string; onRefresh: () => Promise<void> }) {
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [remoteRows, setRows] = useState(users);
  const rows = !filter && !query.trim() ? users : remoteRows;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const toast = useAdminToast();
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (!filter && !query.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true); setError(null);
      const params = new URLSearchParams({ filter, q: query.trim().replace(/^#/, ""), limit: "200" });
      void riskRequest<RiskOverviewResponse>(`/api/admin/risk/overview?${params}`, { signal: controller.signal })
        .then((data) => { if (!controller.signal.aborted) setRows(data.users); })
        .catch((err) => { if (!controller.signal.aborted) setError(riskError(err)); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [filter, query, users]);
  function open(row: RiskOverviewUserRow, action: AdminUserRiskAction, label: string) {
    setTarget({ row, action, label }); setReason(""); setActionError(null);
  }
  async function confirm() {
    if (!target || busy) return;
    setBusy(true); setActionError(null);
    try {
      await riskRequest(`/api/admin/risk/users/${encodeURIComponent(target.row.userId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...target.action, reason: reason.trim() || undefined }),
      });
      toast.success(`${target.label}已完成`); setTarget(null);
      try { await onRefresh(); } catch (err) { setError(`操作已完成，刷新失败：${riskError(err)}`); }
    } catch (err) { setActionError(riskError(err)); toast.error("用户处置失败", riskError(err)); }
    finally { setBusy(false); }
  }
  return (
    <section className="grid min-w-0 gap-4" aria-label="受控与高风险用户">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" aria-label="用户状态筛选">
          {filters.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => { setFilter(value); setLoading(!!value || !!query.trim()); setError(null); }}
            className={`${buttonClass} ${filter === value ? "border-[#c25934]/30 bg-[#f9e6df] text-[#c25934]" : ""}`}>{label}</button>)}
        </div>
        <input type="search" aria-label="搜索风控用户" placeholder="邮箱 / 昵称 / #用户编号" value={query} onChange={(event) => { setQuery(event.target.value); setLoading(!!filter || !!event.target.value.trim()); setError(null); }} className={`${inputClass} sm:max-w-xs`} />
      </div>
      <p className="text-xs text-[var(--ink-soft)]">展示最近匹配的 {rows.length} 个账号；筛选或搜索最多返回 200 个账号。</p>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {loading ? <p role="status" className="py-8 text-center text-sm text-[var(--ink-soft)]">正在查找用户…</p> : !error && rows.length === 0 ? <p className="studio-card border-dashed p-8 text-center text-sm text-[var(--ink-soft)]">当前条件下没有匹配用户。</p> : !error && (
        <div className="studio-card min-w-0 overflow-hidden" aria-busy={busy}>
          <table className="block w-full text-left text-sm xl:table">
            <thead className="hidden bg-[#faf7f1] text-xs text-[var(--ink-soft)] xl:table-header-group"><tr>
              {["用户", "状态", "风险分", "窗口统计", "原因与计数水位", "操作"].map((label) => <th key={label} scope="col" className="px-4 py-3 font-medium">{label}</th>)}
            </tr></thead>
            <tbody className="block divide-y divide-[var(--line)] xl:table-row-group">
              {rows.map((row) => {
                const remaining = row.cooldownUntil ? Math.max(0, Math.ceil((Date.parse(row.cooldownUntil) - now) / 60_000)) : 0;
                const cooldown = row.cooldownActive && remaining > 0;
                return <tr key={row.userId} className="grid min-w-0 gap-3 p-4 sm:grid-cols-2 xl:table-row xl:p-0">
                  <td className="min-w-0 break-all xl:max-w-48 xl:px-4 xl:py-4"><span className="font-mono text-xs text-[#c25934]">#{row.userNo}</span><p className="font-medium">{row.nickname || "未设置昵称"}</p><p className="text-xs text-[var(--ink-soft)]">{row.email}</p></td>
                  <td className="xl:px-4 xl:py-4"><div className="flex flex-wrap gap-1">
                    {row.banned && <span className="rounded-full bg-rose-50 px-2 py-1 text-xs font-medium text-rose-700">{row.banSource === "AUTO_RISK" ? "自动封禁" : "手动封禁"}</span>}
                    {cooldown && <span className="rounded-full bg-amber-50 px-2 py-1 text-xs text-amber-800">冷却中 · 剩余{remaining}分</span>}
                    {row.exempt && <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-800">白名单免控</span>}
                    {!row.banned && !cooldown && !row.exempt && <span className="text-xs text-[var(--ink-soft)]">正常</span>}
                  </div></td>
                  <td className="xl:px-4 xl:py-4"><span className={`rounded-full px-2.5 py-1 font-mono text-xs font-semibold ${row.riskScore >= 70 ? "bg-rose-50 text-rose-700" : row.riskScore >= 30 ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>风险分 {Math.max(0, Math.min(100, row.riskScore))}</span></td>
                  <td className="text-xs leading-6 text-[var(--ink-soft)] xl:px-4 xl:py-4">涉黄拒稿 {row.windowNsfwRejects} 次 · 失败率 {row.windowActionableJobs ? Math.round(row.windowActionableFails / row.windowActionableJobs * 100) : 0}%</td>
                  <td className="min-w-0 break-words text-xs leading-6 text-[var(--ink-soft)] xl:max-w-52 xl:px-4 xl:py-4">
                    <p>{[row.banReason, row.cooldownReason, row.exemptReason].filter(Boolean).join("；") || "暂无处置原因"}</p>
                    {row.strikeResetAt && <p>计数水位：{formatRiskTime(row.strikeResetAt)}</p>}
                  </td>
                  <td className="xl:max-w-64 xl:px-4 xl:py-4"><div className="flex flex-wrap gap-1.5">
                    {row.banned ? <button disabled={busy} className={buttonClass} onClick={() => open(row, { action: "unban" }, "解封并清零")}>解封并清零</button> : row.role.toUpperCase() !== "ADMIN" && row.userId !== adminId && <button disabled={busy} className={`${buttonClass} text-rose-700`} onClick={() => open(row, { action: "ban" }, "封禁")}>封禁</button>}
                    {cooldown && <button disabled={busy} className={buttonClass} onClick={() => open(row, { action: "clear_cooldown", resetStrikes: true }, "解除冷却")}>解除冷却</button>}
                    <button disabled={busy} className={buttonClass} onClick={() => open(row, { action: "reset_strikes" }, "清零计数")}>清零计数</button>
                    <button disabled={busy} className={buttonClass} onClick={() => open(row, { action: "set_exempt", exempt: !row.exempt }, row.exempt ? "移出白名单" : "白名单")}>{row.exempt ? "移出白名单" : "白名单"}</button>
                  </div></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      )}
      <AdminConfirmDialog open={!!target} busy={busy} onClose={() => setTarget(null)} onConfirm={() => void confirm()} title={target?.label || "用户处置"} confirmLabel="确认执行"
        tone={target?.action.action === "ban" ? "danger" : "primary"} error={actionError}
        description={`目标账号：${target?.row.email || ""}。${target?.action.action === "unban" || target?.action.action === "clear_cooldown" || target?.action.action === "reset_strikes" ? "将更新计数水位，历史风险不再计入新窗口。" : "本次操作将写入审计流水。"}`}>
        <label htmlFor="risk-action-reason" className="text-sm text-[var(--ink-soft)]">操作原因（选填）</label>
        <textarea autoFocus id="risk-action-reason" maxLength={300} disabled={busy} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} />
      </AdminConfirmDialog>
    </section>
  );
}
