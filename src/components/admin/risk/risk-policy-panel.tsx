"use client";

import { useState, type FormEvent } from "react";
import { riskPolicyPatchSchema, type RiskPolicy } from "@/lib/risk/contracts";
import { AdminSwitch } from "../ui/admin-switch";
import { useAdminToast } from "../hooks/use-admin-toast";
import { formatRiskTime, inputClass, primaryClass, riskError, riskRequest } from "./risk-ui";

const fields = [
  ["windowHours", "统计窗口（小时）", "统计最近 1–168 小时的风险信号", 1, 168],
  ["nsfwWarnThreshold", "涉黄拒稿警告阈值（次）", "达到此次数记录警告，1–50 次", 1, 50],
  ["nsfwCooldownThreshold", "涉黄拒稿冷却阈值（次）", "达到此次数进入冷却，1–100 次", 1, 100],
  ["nsfwCooldownMinutes", "涉黄冷却时长（分钟）", "5–10080 分钟", 5, 10080],
  ["nsfwBanThreshold", "涉黄拒稿封禁阈值（次）", "达到此次数自动封禁，1–200 次", 1, 200],
  ["failRateMinJobs", "失败率最少任务数", "至少积累 3–500 个任务后评估", 3, 500],
  ["failRateThreshold", "高失败率阈值", "0.30–1.00，例如 0.75 表示 75%", 0.3, 1],
  ["failRateCooldownMinutes", "高失败率冷却时长（分钟）", "5–10080 分钟", 5, 10080],
  ["sharedIpAlertThreshold", "共享 IP 告警账号数", "同 IP 达到 2–50 个账号时告警", 2, 50],
] as const;

export function RiskPolicyPanel({ policy, onSaved }: { policy: RiskPolicy; onSaved: (policy: RiskPolicy) => void }) {
  const [draft, setDraft] = useState(policy);
  const [keywords, setKeywords] = useState(policy.customGuardrailKeywords.join("\n"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useAdminToast();
  async function save(event: FormEvent) {
    event.preventDefault(); setError(null);
    if (!(draft.nsfwWarnThreshold <= draft.nsfwCooldownThreshold && draft.nsfwCooldownThreshold <= draft.nsfwBanThreshold)) {
      setError("阈值需满足：警告阈值 ≤ 冷却阈值 ≤ 封禁阈值"); return;
    }
    const { updatedAt: _updatedAt, ...values } = draft;
    void _updatedAt;
    const parsed = riskPolicyPatchSchema.safeParse({ ...values, customGuardrailKeywords: [...new Set(keywords.split(/[,，\n]/).map((word) => word.trim()).filter(Boolean))] });
    if (!parsed.success) { setError("请检查参数范围；关键词最多 100 个，每个不超过 64 字。"); return; }
    setBusy(true);
    try {
      const result = await riskRequest<{ policy: RiskPolicy }>("/api/admin/risk/policy", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data),
      });
      setDraft(result.policy); setKeywords(result.policy.customGuardrailKeywords.join("\n"));
      onSaved(result.policy); toast.success("风控策略已保存", "新的策略已生效");
    } catch (err) { setError(riskError(err)); toast.error("策略保存失败", riskError(err)); }
    finally { setBusy(false); }
  }
  return (
    <form onSubmit={save} className="studio-card grid gap-5 p-5 md:p-6">
      <div><h2 className="text-lg font-semibold">自动风控策略</h2><p className="mt-1 text-sm text-[var(--ink-soft)]">按统计窗口评估风险，处置阈值由轻到重递增。</p></div>
      <fieldset disabled={busy} className="grid min-w-0 gap-5">
        <div className="grid gap-4 rounded-xl border border-[var(--line)] bg-[#faf7f1] p-4">
          <AdminSwitch label="启用风控引擎" checked={draft.isEnabled} disabled={busy} onCheckedChange={(isEnabled) => setDraft({ ...draft, isEnabled })} />
          <AdminSwitch label="启用自动处置" hint="关闭即进入仅记录观察模式，不执行自动冷却或封禁。" checked={draft.autoActionEnabled} disabled={busy} onCheckedChange={(autoActionEnabled) => setDraft({ ...draft, autoActionEnabled })} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map(([key, label, hint, min, max]) => <div key={key}>
            <label htmlFor={`risk-${key}`} className="mb-1.5 block text-sm font-medium">{label}</label>
            <input id={`risk-${key}`} type="number" required min={min} max={max} step={key === "failRateThreshold" ? 0.01 : 1} value={Number.isNaN(draft[key]) ? "" : draft[key]}
              aria-describedby={`risk-${key}-hint`} className={inputClass} onChange={(event) => setDraft({ ...draft, [key]: event.target.valueAsNumber })} />
            <p id={`risk-${key}-hint`} className="mt-1 text-xs text-[var(--ink-soft)]">{hint}</p>
          </div>)}
        </div>
        <div><label htmlFor="risk-keywords" className="mb-1.5 block text-sm font-medium">自定义上游拒稿关键词</label>
          <textarea id="risk-keywords" rows={4} value={keywords} onChange={(event) => setKeywords(event.target.value)} className={inputClass} aria-describedby="risk-keywords-hint" />
          <p id="risk-keywords-hint" className="mt-1 text-xs text-[var(--ink-soft)]">使用逗号或换行分隔；最多 100 个，每个不超过 64 字。保存时自动去重。</p>
        </div>
      </fieldset>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
        <span className="text-xs text-[var(--ink-soft)]">最近保存：{formatRiskTime(draft.updatedAt)}</span>
        <button type="submit" disabled={busy} className={primaryClass}>{busy ? "保存中…" : "保存风控策略"}</button>
      </div>
    </form>
  );
}
