"use client";

import {
  CheckCircle2,
  Cloud,
  Film,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { H3VideoAdminConfigDTO } from "@/lib/h3-video/catalog";
import {
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS,
} from "@/lib/h3-video/prompt-assist-shared";
import { cn } from "@/lib/utils";
import { useAdminToast } from "./hooks/use-admin-toast";

type VideoStats = {
  totalJobs: number;
  todayJobs: number;
  todaySiteDailyUsed: number;
  activeJobs: number;
  r2PersistedJobs: number;
  failedJobs: number;
};

type H3VideoConfigFormProps = {
  initialConfig: H3VideoAdminConfigDTO;
  initialStats: VideoStats;
};

export function H3VideoConfigForm({
  initialConfig,
  initialStats,
}: H3VideoConfigFormProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const [isPending, startTransition] = useTransition();

  const [enabled, setEnabled] = useState(initialConfig.enabled);
  const [baseUrl, setBaseUrl] = useState(initialConfig.baseUrl);
  const [cardCode, setCardCode] = useState("");
  const [hasCardCode, setHasCardCode] = useState(initialConfig.hasCardCode);
  const [cardCodePreview, setCardCodePreview] = useState(initialConfig.cardCodePreview);
  const [siteDailyLimit, setSiteDailyLimit] = useState(
    String(initialConfig.siteDailyLimit),
  );
  const [dailyLimitPerUser, setDailyLimitPerUser] = useState(
    String(initialConfig.dailyLimitPerUser),
  );
  const [maxActivePerUser, setMaxActivePerUser] = useState(
    String(initialConfig.maxActivePerUser),
  );

  const [r2Endpoint, setR2Endpoint] = useState(initialConfig.r2Endpoint);
  const [r2Bucket, setR2Bucket] = useState(initialConfig.r2Bucket);
  const [r2PublicBaseUrl, setR2PublicBaseUrl] = useState(initialConfig.r2PublicBaseUrl);
  const [r2AccessKeyId, setR2AccessKeyId] = useState(initialConfig.r2AccessKeyId);
  const [r2SecretAccessKey, setR2SecretAccessKey] = useState("");
  const [hasR2Secret, setHasR2Secret] = useState(initialConfig.hasR2Secret);
  const [r2Configured, setR2Configured] = useState(initialConfig.r2Configured);
  const [r2Source, setR2Source] = useState(initialConfig.r2Source);

  const [promptAssistEnabled, setPromptAssistEnabled] = useState(
    initialConfig.promptAssistEnabled,
  );
  const [promptAssistBaseUrl, setPromptAssistBaseUrl] = useState(
    initialConfig.promptAssistBaseUrl,
  );
  const [promptAssistModel, setPromptAssistModel] = useState(initialConfig.promptAssistModel);
  const [promptAssistApiKey, setPromptAssistApiKey] = useState("");
  const [hasPromptAssistApiKey, setHasPromptAssistApiKey] = useState(
    initialConfig.hasPromptAssistApiKey,
  );
  const [promptAssistApiKeyPreview, setPromptAssistApiKeyPreview] = useState(
    initialConfig.promptAssistApiKeyPreview,
  );
  const [promptAssistSystemPrompt, setPromptAssistSystemPrompt] = useState(
    initialConfig.promptAssistSystemPrompt,
  );
  const [promptAssistConfigured, setPromptAssistConfigured] = useState(
    initialConfig.promptAssistConfigured,
  );

  const [saving, setSaving] = useState(false);
  const [testingH3, setTestingH3] = useState(false);
  const [testingR2, setTestingR2] = useState(false);
  const [testingPromptAssist, setTestingPromptAssist] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [h3TestPresets, setH3TestPresets] = useState<
    Array<{ name: string; label: string; family: string; available: boolean }>
  >([]);
  const [r2TestMessage, setR2TestMessage] = useState<string | null>(null);
  const [promptAssistTestMessage, setPromptAssistTestMessage] = useState<string | null>(null);

  async function handleSave(overrides?: {
    clearCardCode?: boolean;
    clearR2Secret?: boolean;
    clearPromptAssistApiKey?: boolean;
  }) {
    setError(null);
    setSaving(true);
    try {
      const response = await fetch("/api/admin/video-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          baseUrl: baseUrl.trim() || "https://h3.example.invalid",
          cardCode: cardCode.trim() ? cardCode.trim() : null,
          clearCardCode: overrides?.clearCardCode ?? false,
          siteDailyLimit: Math.max(0, Math.min(100_000, Math.floor(Number(siteDailyLimit) || 0))),
          dailyLimitPerUser: Math.max(0, Math.min(1000, Math.floor(Number(dailyLimitPerUser) || 0))),
          maxActivePerUser: Math.max(1, Math.min(10, Math.floor(Number(maxActivePerUser) || 1))),
          r2Endpoint: r2Endpoint.trim(),
          r2Bucket: r2Bucket.trim(),
          r2PublicBaseUrl: r2PublicBaseUrl.trim(),
          r2AccessKeyId: r2AccessKeyId.trim(),
          r2SecretAccessKey: r2SecretAccessKey.trim() ? r2SecretAccessKey.trim() : null,
          clearR2Secret: overrides?.clearR2Secret ?? false,
          promptAssistEnabled,
          promptAssistBaseUrl: promptAssistBaseUrl.trim(),
          promptAssistModel: promptAssistModel.trim(),
          promptAssistApiKey: promptAssistApiKey.trim() ? promptAssistApiKey.trim() : null,
          clearPromptAssistApiKey: overrides?.clearPromptAssistApiKey ?? false,
          promptAssistSystemPrompt: promptAssistSystemPrompt.trim(),
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: { config: H3VideoAdminConfigDTO };
        error?: string;
      };
      if (!response.ok || !result.data) {
        const msg = result.error || "保存 H3 视频配置失败";
        setError(msg);
        toast.error("保存失败", msg);
        return;
      }

      const next = result.data.config;
      setEnabled(next.enabled);
      setBaseUrl(next.baseUrl);
      setCardCode("");
      setHasCardCode(next.hasCardCode);
      setCardCodePreview(next.cardCodePreview);
      setSiteDailyLimit(String(next.siteDailyLimit));
      setDailyLimitPerUser(String(next.dailyLimitPerUser));
      setMaxActivePerUser(String(next.maxActivePerUser));
      setR2Endpoint(next.r2Endpoint);
      setR2Bucket(next.r2Bucket);
      setR2PublicBaseUrl(next.r2PublicBaseUrl);
      setR2AccessKeyId(next.r2AccessKeyId);
      setR2SecretAccessKey("");
      setHasR2Secret(next.hasR2Secret);
      setR2Configured(next.r2Configured);
      setR2Source(next.r2Source);
      setPromptAssistEnabled(next.promptAssistEnabled);
      setPromptAssistBaseUrl(next.promptAssistBaseUrl);
      setPromptAssistModel(next.promptAssistModel);
      setPromptAssistApiKey("");
      setHasPromptAssistApiKey(next.hasPromptAssistApiKey);
      setPromptAssistApiKeyPreview(next.promptAssistApiKeyPreview);
      setPromptAssistSystemPrompt(next.promptAssistSystemPrompt);
      setPromptAssistConfigured(next.promptAssistConfigured);

      toast.success("H3 视频配置已保存", next.enabled ? "视频功能已对前台开放" : "当前仅管理员可见");
      startTransition(() => router.refresh());
    } catch (err) {
      const msg = err instanceof Error ? err.message : "网络异常，保存 H3 视频配置失败";
      setError(msg);
      toast.error("保存失败", msg);
    } finally {
      setSaving(false);
    }
  }

  async function handleTestH3() {
    setError(null);
    setTestingH3(true);
    setH3TestPresets([]);
    try {
      const response = await fetch("/api/admin/video-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test_h3",
          baseUrl: baseUrl.trim(),
          cardCode: cardCode.trim() || undefined,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: {
          availableCount: number;
          presetCount: number;
          allowedAvailableCount?: number;
          allowedPresetCount?: number;
          presets: Array<{ name: string; label: string; family: string; available: boolean }>;
        };
        error?: string;
      };
      if (!response.ok || !result.data) {
        const msg = result.error || "H3 连通性测试失败";
        setError(msg);
        toast.error("H3 连通测试失败", msg);
        return;
      }
      setH3TestPresets(result.data.presets);
      const allowedSummary =
        typeof result.data.allowedAvailableCount === "number" &&
        typeof result.data.allowedPresetCount === "number"
          ? `（前台 15s/30s 开放档位 ${result.data.allowedAvailableCount}/${result.data.allowedPresetCount} 可用）`
          : "";
      toast.success(
        "H3 通道连通成功",
        `已拉取 ${result.data.availableCount}/${result.data.presetCount} 个上游档位${allowedSummary}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "网络异常，H3 连通性测试失败";
      setError(msg);
      toast.error("H3 连通测试失败", msg);
    } finally {
      setTestingH3(false);
    }
  }

  async function handleTestR2() {
    setError(null);
    setR2TestMessage(null);
    setTestingR2(true);
    try {
      const response = await fetch("/api/admin/video-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test_r2",
          r2Endpoint: r2Endpoint.trim() || undefined,
          r2Bucket: r2Bucket.trim() || undefined,
          r2PublicBaseUrl: r2PublicBaseUrl.trim() || undefined,
          r2AccessKeyId: r2AccessKeyId.trim() || undefined,
          r2SecretAccessKey: r2SecretAccessKey.trim() || undefined,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: { bucket: string; ok: boolean };
        error?: string;
      };
      if (!response.ok || !result.data) {
        const msg = result.error || "R2 连通性测试失败";
        setError(msg);
        toast.error("R2 测试失败", msg);
        return;
      }
      const msg = `Cloudflare R2 存储桶「${result.data.bucket}」连通成功`;
      setR2TestMessage(msg);
      toast.success("R2 连通成功", msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "网络异常，R2 连通性测试失败";
      setError(msg);
      toast.error("R2 测试失败", msg);
    } finally {
      setTestingR2(false);
    }
  }

  async function handleTestPromptAssist() {
    setError(null);
    setPromptAssistTestMessage(null);
    setTestingPromptAssist(true);
    try {
      const response = await fetch("/api/admin/video-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test_prompt_assist",
          promptAssistBaseUrl: promptAssistBaseUrl.trim() || undefined,
          promptAssistModel: promptAssistModel.trim() || undefined,
          promptAssistApiKey: promptAssistApiKey.trim() || undefined,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: { ok: true; model: string; preview: string; latencyMs: number };
        error?: string;
      };
      if (!response.ok || !result.data) {
        const msg = result.error || "AI 提示词 API 连通测试失败";
        setError(msg);
        toast.error("AI 提示词 API 测试失败", msg);
        return;
      }
      const msg = `模型 ${result.data.model} 连通成功（${result.data.latencyMs}ms，返回：${result.data.preview}）`;
      setPromptAssistTestMessage(msg);
      toast.success("AI 提示词接口连通成功", msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "网络异常，AI 提示词 API 连通测试失败";
      setError(msg);
      toast.error("AI 提示词 API 测试失败", msg);
    } finally {
      setTestingPromptAssist(false);
    }
  }

  return (
    <div className="grid gap-6">
      {/* 顶部统计条 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="studio-card rounded-2xl p-4">
          <div className="text-xs text-[var(--ink-soft)]">前台开放状态</div>
          <div className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
            <span
              className={cn(
                "size-2 rounded-full",
                enabled && hasCardCode ? "bg-emerald-500" : "bg-amber-500",
              )}
            />
            {enabled ? (hasCardCode ? "已对外开放" : "已开但缺卡密") : "仅管理员可见"}
          </div>
        </div>
        <div className="studio-card rounded-2xl p-4">
          <div className="text-xs text-[var(--ink-soft)]">今日视频任务</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[var(--ink)]">
            {initialStats.todayJobs}
          </div>
          {Number(siteDailyLimit) > 0 ? (
            <div className="mt-0.5 font-mono text-[11px] text-[var(--accent)]">
              公共池 {initialStats.todaySiteDailyUsed} / {Math.floor(Number(siteDailyLimit))}
            </div>
          ) : null}
        </div>
        <div className="studio-card rounded-2xl p-4">
          <div className="text-xs text-[var(--ink-soft)]">排队 / 出片中</div>
          <div className="mt-1 font-mono text-xl font-semibold text-amber-700">
            {initialStats.activeJobs}
          </div>
        </div>
        <div className="studio-card rounded-2xl p-4">
          <div className="text-xs text-[var(--ink-soft)]">R2 已持久化</div>
          <div className="mt-1 font-mono text-xl font-semibold text-emerald-700">
            {initialStats.r2PersistedJobs} / {initialStats.totalJobs}
          </div>
        </div>
        <div className="studio-card rounded-2xl p-4">
          <div className="text-xs text-[var(--ink-soft)]">存储模式</div>
          <div className="mt-1.5 text-xs font-semibold text-[var(--ink)]">
            {r2Configured
              ? r2Source === "db"
                ? "Cloudflare R2（后台配置）"
                : "Cloudflare R2（环境变量）"
              : "H3 云端 3 天代理兜底"}
          </div>
        </div>
      </div>

      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2">
        {/* 左卡：H3 渠道与卡密 + 独立配额 */}
        <div className="grid gap-6">
          <section className="studio-card rounded-[1.8rem] p-5 md:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)]/70 pb-4">
              <div className="flex items-center gap-2.5">
                <span className="admin-metric-icon">
                  <Film className="size-4.5" aria-hidden />
                </span>
                <div>
                  <h2 className="text-base font-semibold text-[var(--ink)]">
                    MiniMax H3（ReelBox）通道配置
                  </h2>
                  <p className="text-xs text-[var(--ink-soft)]">
                    对接原生 /api/v1 接口，支持幂等防重扣与余额归零取片
                  </p>
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="size-4 accent-[#c25934]"
                />
                前台开放 /video
              </label>
            </div>

            <div className="mt-5 grid gap-4">
              <label className="grid gap-1.5">
                <span className="text-xs font-semibold text-[var(--ink-soft)]">H3 服务根地址</span>
                <input
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://h3.example.invalid"
                  className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div className="grid gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--ink-soft)]">
                    H3 卡密（AES-GCM 加密存储）
                  </span>
                  {hasCardCode ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700">
                      <CheckCircle2 className="size-3" /> 已保存：{cardCodePreview}
                    </span>
                  ) : (
                    <span className="text-[11px] text-amber-700">尚未配置卡密</span>
                  )}
                </div>
                <input
                  type="password"
                  value={cardCode}
                  onChange={(e) => setCardCode(e.target.value)}
                  placeholder={hasCardCode ? "留空保持当前已保存卡密不变，输入新卡密则覆盖" : "输入 H3 卡密"}
                  className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={testingH3}
                    onClick={() => void handleTestH3()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[#fffaf2] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    {testingH3 ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3.5" />
                    )}
                    测试 H3 连通并拉取档位
                  </button>
                  {hasCardCode ? (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave({ clearCardCode: true })}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                    >
                      <Trash2 className="size-3.5" /> 清空卡密
                    </button>
                  ) : null}
                </div>
              </div>

              {h3TestPresets.length > 0 ? (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
                  <div className="text-xs font-semibold text-emerald-800">
                    实时可用档位与模板（{h3TestPresets.filter((p) => p.available).length} 项可用）
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {h3TestPresets.map((item) => (
                      <span
                        key={item.name}
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                          item.available
                            ? "bg-white text-emerald-800 ring-1 ring-emerald-200"
                            : "bg-stone-100 text-stone-400 line-through",
                        )}
                      >
                        {item.label} ({item.name})
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </section>

          <section className="studio-card rounded-[1.8rem] p-5 md:p-6">
            <div className="flex items-center gap-2.5 border-b border-[var(--line)]/70 pb-4">
              <span className="admin-metric-icon">
                <Sliders className="size-4.5" aria-hidden />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[var(--ink)]">
                  独立视频额度与并发风控
                </h2>
                <p className="text-xs text-[var(--ink-soft)]">
                  与生图积分完全隔离；失败或取消的任务自动退回次数
                </p>
              </div>
            </div>

            <div className="mt-5 grid gap-4">
              <label className="grid gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--ink-soft)]">
                    全站每日共享免费池（先到先得）
                  </span>
                  {Number(siteDailyLimit) > 0 ? (
                    <span className="rounded-full bg-[#fff3e8] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--accent)]">
                      今日已领 {initialStats.todaySiteDailyUsed} / {Math.floor(Number(siteDailyLimit))}
                    </span>
                  ) : null}
                </div>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={siteDailyLimit}
                  onChange={(e) => setSiteDailyLimit(e.target.value)}
                  className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
                <span className="text-[11px] text-[var(--ink-soft)]">
                  设为 0 表示不启用全站共享池；&gt;0 时全站用户每天按北京时间 00:00 刷新先到先得，失败/取消自动回池；抢完后有永久次数的用户仍可走专属通道
                </span>
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-1.5">
                  <span className="text-xs font-semibold text-[var(--ink-soft)]">
                    每人每日免费视频上限
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={dailyLimitPerUser}
                    onChange={(e) => setDailyLimitPerUser(e.target.value)}
                    className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                  <span className="text-[11px] text-[var(--ink-soft)]">
                    开启全站池时设为 0 表示不限单人（纯拼手速），设为正整数可防单人刷光全站池；关闭全站池时设为 0 表示仅永久次数可用
                  </span>
                </label>

                <label className="grid gap-1.5">
                  <span className="text-xs font-semibold text-[var(--ink-soft)]">
                    单用户最大同时进行任务数
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={maxActivePerUser}
                    onChange={(e) => setMaxActivePerUser(e.target.value)}
                    className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                  <span className="text-[11px] text-[var(--ink-soft)]">
                    推荐设为 1–2，避免单人占满 H3 卡密并发上限
                  </span>
                </label>
              </div>
            </div>

            <p className="mt-4 rounded-xl border border-[var(--line)]/70 bg-[#faf6ef] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--ink-soft)]">
              提示：给指定用户单独发放或扣减永久视频次数，请前往「用户管理」点击任意用户打开 360° 档案抽屉，在「H3 视频额度」卡片直接操作。
            </p>
          </section>
        </div>

        {/* 右卡：Cloudflare R2 持久化配置 */}
        <section className="studio-card flex flex-col justify-between rounded-[1.8rem] p-5 md:p-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)]/70 pb-4">
              <div className="flex items-center gap-2.5">
                <span className="admin-metric-icon">
                  <Cloud className="size-4.5" aria-hidden />
                </span>
                <div>
                  <h2 className="text-base font-semibold text-[var(--ink)]">
                    Cloudflare R2 视频持久化存储
                  </h2>
                  <p className="text-xs text-[var(--ink-soft)]">
                    出片完成后自动转存到 R2 长期保存，零占用源站服务器硬盘
                  </p>
                </div>
              </div>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                  r2Configured
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-amber-100 text-amber-800",
                )}
              >
                {r2Configured ? "R2 已就绪" : "未配置（暂存 3 天）"}
              </span>
            </div>

            <div className="mt-5 grid gap-4">
              <label className="grid gap-1.5">
                <span className="text-xs font-semibold text-[var(--ink-soft)]">R2 S3 Endpoint</span>
                <input
                  type="url"
                  value={r2Endpoint}
                  onChange={(e) => setR2Endpoint(e.target.value)}
                  placeholder="https://<account_id>.r2.cloudflarestorage.com"
                  className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-1.5">
                  <span className="text-xs font-semibold text-[var(--ink-soft)]">Bucket 名称</span>
                  <input
                    type="text"
                    value={r2Bucket}
                    onChange={(e) => setR2Bucket(e.target.value)}
                    placeholder="narra-videos"
                    className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="grid gap-1.5">
                  <span className="text-xs font-semibold text-[var(--ink-soft)]">
                    公开访问域名（可选）
                  </span>
                  <input
                    type="url"
                    value={r2PublicBaseUrl}
                    onChange={(e) => setR2PublicBaseUrl(e.target.value)}
                    placeholder="https://video-cdn.example.com"
                    className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>
              </div>

              <label className="grid gap-1.5">
                <span className="text-xs font-semibold text-[var(--ink-soft)]">Access Key ID</span>
                <input
                  type="text"
                  value={r2AccessKeyId}
                  onChange={(e) => setR2AccessKeyId(e.target.value)}
                  placeholder="输入 R2 API Token 的 Access Key ID"
                  className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div className="grid gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--ink-soft)]">
                    Secret Access Key（加密存储）
                  </span>
                  {hasR2Secret ? (
                    <span className="text-[11px] font-medium text-emerald-700">已安全保存</span>
                  ) : null}
                </div>
                <input
                  type="password"
                  value={r2SecretAccessKey}
                  onChange={(e) => setR2SecretAccessKey(e.target.value)}
                  placeholder={hasR2Secret ? "留空保持当前密钥不变" : "输入 R2 Secret Access Key"}
                  className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={testingR2}
                  onClick={() => void handleTestR2()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[#fffaf2] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                >
                  {testingR2 ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="size-3.5" />
                  )}
                  测试 R2 连通性
                </button>
                {hasR2Secret ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave({ clearR2Secret: true })}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="size-3.5" /> 清空 R2 密钥
                  </button>
                ) : null}
              </div>

              {r2TestMessage ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                  {r2TestMessage}
                </div>
              ) : null}

              <div className="rounded-xl border border-[var(--line)]/70 bg-[#faf6ef] p-3.5 text-xs leading-relaxed text-[var(--ink-soft)]">
                <p className="font-semibold text-[var(--ink)]">关于公开域名与播放方式：</p>
                <p className="mt-1">
                  公开访问域名可留空——未绑定自定义域名时，系统会自动为 R2 里的 mp4 / 封面签发 1 小时有效的预签名 URL 并 302 跳转，原生支持进度条拖动且不消耗源站服务器流量。
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-end border-t border-[var(--line)]/70 pt-5">
            <button
              type="button"
              disabled={saving || isPending}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-2 rounded-2xl bg-[#5a4a3b] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_12px_24px_rgba(84,52,29,0.2)] transition hover:bg-[var(--accent)] disabled:opacity-50"
            >
              {saving || isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              保存全部 H3 视频配置
            </button>
          </div>
        </section>
      </div>

      {/* 底部通栏卡：AI 视频提示词助手（OpenAI 兼容接口） */}
      <section className="studio-card rounded-[1.8rem] p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)]/70 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="admin-metric-icon">
              <Sparkles className="size-4.5" aria-hidden />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--ink)]">
                AI 视频提示词助手（OpenAI 兼容 API）
              </h2>
              <p className="text-xs text-[var(--ink-soft)]">
                前台默认由用户自带 API（仅存用户浏览器本地，后台不收录）；此处仅作可选站长公共兜底通道，留空即可
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                promptAssistConfigured
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-stone-100 text-stone-600",
              )}
            >
              {promptAssistConfigured ? "API 已就绪" : "未配置 API"}
            </span>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--ink)]">
              <input
                type="checkbox"
                checked={promptAssistEnabled}
                onChange={(e) => setPromptAssistEnabled(e.target.checked)}
                className="size-4 accent-[#c25934]"
              />
              前台开放 AI 写词
            </label>
          </div>
        </div>

        <div className="mt-5 grid gap-4 xl:grid-cols-3">
          <label className="grid gap-1.5">
            <span className="text-xs font-semibold text-[var(--ink-soft)]">API Base URL</span>
            <input
              type="url"
              value={promptAssistBaseUrl}
              onChange={(e) => setPromptAssistBaseUrl(e.target.value)}
              placeholder="https://api.deepseek.com/v1"
              className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>

          <label className="grid gap-1.5">
            <span className="text-xs font-semibold text-[var(--ink-soft)]">模型名称（Model）</span>
            <input
              type="text"
              value={promptAssistModel}
              onChange={(e) => setPromptAssistModel(e.target.value)}
              placeholder="deepseek-chat / gpt-4o-mini"
              className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--ink-soft)]">
                API Key（AES-GCM 加密存储）
              </span>
              {hasPromptAssistApiKey ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-700">
                  <CheckCircle2 className="size-3" /> {promptAssistApiKeyPreview || "已保存"}
                </span>
              ) : null}
            </div>
            <input
              type="password"
              value={promptAssistApiKey}
              onChange={(e) => setPromptAssistApiKey(e.target.value)}
              placeholder={hasPromptAssistApiKey ? "留空保持当前密钥不变" : "输入 API Key"}
              className="rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>

        <div className="mt-4 grid gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--ink-soft)]">
              自定义 System Prompt（留空则自动使用内置融合版 MiniMax H3 官方规范）
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPromptAssistSystemPrompt(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT)}
                className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
              >
                载入内置默认模板以便微调
              </button>
              {promptAssistSystemPrompt ? (
                <button
                  type="button"
                  onClick={() => setPromptAssistSystemPrompt("")}
                  className="text-[11px] font-medium text-[var(--ink-soft)] hover:text-rose-600"
                >
                  恢复留空默认
                </button>
              ) : null}
            </div>
          </div>
          <textarea
            value={promptAssistSystemPrompt}
            onChange={(e) => setPromptAssistSystemPrompt(e.target.value)}
            rows={5}
            maxLength={H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS}
            placeholder="留空时自动启用：MiniMax H3 六区块（30s 自动双半段 ---------）+ 光学色温与单意图运镜 + 说话人/口型语速预算 + 三层分时间码声景（可在上方点击“载入内置默认模板”查看完整原文并修改）"
            className="w-full rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
          <div className="flex justify-end font-mono text-[10px] text-[var(--ink-soft)]">
            {promptAssistSystemPrompt.length} / {H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={testingPromptAssist}
              onClick={() => void handleTestPromptAssist()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[#fffaf2] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
            >
              {testingPromptAssist ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="size-3.5" />
              )}
              测试 AI 接口连通性
            </button>
            {hasPromptAssistApiKey ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave({ clearPromptAssistApiKey: true })}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
              >
                <Trash2 className="size-3.5" /> 清空 API Key
              </button>
            ) : null}
          </div>

          <button
            type="button"
            disabled={saving || isPending}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#5a4a3b] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_12px_24px_rgba(84,52,29,0.2)] transition hover:bg-[var(--accent)] disabled:opacity-50"
          >
            {saving || isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Save className="size-4" />
            )}
            保存全部 H3 视频配置
          </button>
        </div>

        {promptAssistTestMessage ? (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
            {promptAssistTestMessage}
          </div>
        ) : null}
      </section>
    </div>
  );
}
