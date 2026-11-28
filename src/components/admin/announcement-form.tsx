"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  Eye,
  LayoutPanelTop,
  Loader2,
  Megaphone,
  MessageSquareMore,
  PowerOff,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";

import {
  AnnouncementBannerView,
  AnnouncementModalView,
} from "@/components/announcement/site-announcement";
import type {
  AnnouncementTone,
  SiteAnnouncementConfigDTO,
} from "@/lib/announcement";
import { cn } from "@/lib/utils";
import { useAdminToast } from "./hooks/use-admin-toast";

type AnnouncementFormProps = {
  initialConfig: SiteAnnouncementConfigDTO;
};

const TONE_OPTIONS: Array<{
  value: AnnouncementTone;
  label: string;
  desc: string;
  icon: typeof Megaphone;
}> = [
  {
    value: "info",
    label: "常规通知",
    desc: "柔和米棕风格，适合功能更新与使用说明",
    icon: Megaphone,
  },
  {
    value: "warning",
    label: "重要提醒",
    desc: "暖陶橙强调，适合加群核验与规则变动",
    icon: AlertTriangle,
  },
  {
    value: "danger",
    label: "紧急公告",
    desc: "醒目警示红，适合停服维护与账号清退",
    icon: ShieldAlert,
  },
];

export function AnnouncementForm({ initialConfig }: AnnouncementFormProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const [isPending, startTransition] = useTransition();

  const [enabled, setEnabled] = useState(initialConfig.enabled);
  const [showBanner, setShowBanner] = useState(initialConfig.showBanner);
  const [showModal, setShowModal] = useState(initialConfig.showModal);
  const [tone, setTone] = useState<AnnouncementTone>(initialConfig.tone);
  const [title, setTitle] = useState(initialConfig.title);
  const [bannerText, setBannerText] = useState(initialConfig.bannerText);
  const [content, setContent] = useState(initialConfig.content);
  const [dismissible, setDismissible] = useState(initialConfig.dismissible);
  const [version, setVersion] = useState(initialConfig.version);
  const [updatedAt, setUpdatedAt] = useState<string | null>(initialConfig.updatedAt);
  const [republish, setRepublish] = useState(true);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const previewConfig: SiteAnnouncementConfigDTO = {
    enabled: true,
    showBanner,
    showModal,
    tone,
    title: title.trim() || "示例公告标题",
    bannerText: bannerText.trim(),
    content: content.trim() || "这里将展示你在左侧填写的站内公告正文内容。",
    dismissible,
    version,
    updatedAt: updatedAt ?? new Date().toISOString(),
  };

  async function submitUpdate(overrides?: Partial<{
    enabled: boolean;
    republish: boolean;
  }>) {
    setError(null);
    setSavedNotice(null);

    const nextEnabled = overrides?.enabled ?? enabled;
    const nextRepublish = overrides?.republish ?? republish;

    const response = await fetch("/api/admin/announcement", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: nextEnabled,
        showBanner,
        showModal,
        tone,
        title,
        bannerText,
        content,
        dismissible,
        republish: nextEnabled ? nextRepublish : false,
      }),
    });

    const result = (await response.json().catch(() => ({}))) as {
      data?: SiteAnnouncementConfigDTO;
      error?: string;
    };

    if (!response.ok || !result.data) {
      const msg = result.error || "保存公告失败";
      setError(msg);
      toast.error("公告保存失败", msg);
      return;
    }

    const updated = result.data;
    setEnabled(updated.enabled);
    setShowBanner(updated.showBanner);
    setShowModal(updated.showModal);
    setTone(updated.tone);
    setTitle(updated.title);
    setBannerText(updated.bannerText);
    setContent(updated.content);
    setDismissible(updated.dismissible);
    setVersion(updated.version);
    setUpdatedAt(updated.updatedAt);

    const notice = updated.enabled
      ? `已发布（v${updated.version}）`
      : "已关闭站内公告";
    setSavedNotice(notice);
    toast.success(notice);
    setTimeout(() => setSavedNotice(null), 3500);
    startTransition(() => router.refresh());
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,0.85fr)]">
      {/* 左侧编辑表单 */}
      <div className="studio-card rounded-[1.8rem] p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--line)]/70 pb-5">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-semibold text-[var(--ink)] sm:text-xl">
                公告配置与内容
              </h2>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                  enabled
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-[#efe8dc] text-[var(--ink-soft)]",
                )}
              >
                {enabled ? `生效中 · v${version}` : `未启用 · v${version}`}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--ink-soft)] sm:text-sm">
              支持随时编辑、一键下线，前台将在用户下次访问或切换页面时立即生效。
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={() => setEnabled((prev) => !prev)}
            className={cn(
              "inline-flex items-center gap-2.5 rounded-full border px-4 py-2 text-sm font-semibold transition",
              enabled
                ? "border-emerald-600/30 bg-emerald-50 text-emerald-800"
                : "border-[var(--line)] bg-white/70 text-[var(--ink-soft)]",
            )}
          >
            <span
              className={cn(
                "size-2.5 rounded-full",
                enabled ? "bg-emerald-500" : "bg-[#b8ab9e]",
              )}
            />
            <span>{enabled ? "已开启展示" : "已关闭展示"}</span>
          </button>
        </div>

        {/* 展示方式 */}
        <div className="mt-5">
          <div className="text-sm font-semibold text-[var(--ink)]">
            展示形式（可单选或双开）
          </div>
          <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setShowBanner((prev) => !prev)}
              className={cn(
                "flex items-start gap-3 rounded-2xl border p-4 text-left transition",
                showBanner
                  ? "border-[var(--accent)] bg-[var(--accent)]/6 ring-1 ring-[var(--accent)]/25"
                  : "border-[var(--line)] bg-white/60 hover:border-[var(--accent)]/40",
              )}
            >
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-xl",
                  showBanner
                    ? "bg-[var(--accent)]/15 text-[var(--accent)]"
                    : "bg-[#efe8dc] text-[var(--ink-soft)]",
                )}
              >
                <LayoutPanelTop className="size-4.5" aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                  <span>顶部横幅</span>
                  <span className="text-[11px] font-medium text-[var(--ink-soft)]">
                    {showBanner ? "已选" : "未选"}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
                  固定显示在站点顶部导航上方，轻量醒目，可点「查看详情」展开全文。
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setShowModal((prev) => !prev)}
              className={cn(
                "flex items-start gap-3 rounded-2xl border p-4 text-left transition",
                showModal
                  ? "border-[var(--accent)] bg-[var(--accent)]/6 ring-1 ring-[var(--accent)]/25"
                  : "border-[var(--line)] bg-white/60 hover:border-[var(--accent)]/40",
              )}
            >
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-xl",
                  showModal
                    ? "bg-[var(--accent)]/15 text-[var(--accent)]"
                    : "bg-[#efe8dc] text-[var(--ink-soft)]",
                )}
              >
                <MessageSquareMore className="size-4.5" aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                  <span>进站弹窗</span>
                  <span className="text-[11px] font-medium text-[var(--ink-soft)]">
                    {showModal ? "已选" : "未选"}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
                  用户进站时居中强提醒展示完整正文，点击确认后该版本不再重复弹出。
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* 提醒级别 */}
        <div className="mt-5">
          <div className="text-sm font-semibold text-[var(--ink)]">视觉级别</div>
          <div className="mt-2.5 grid gap-2.5 sm:grid-cols-3">
            {TONE_OPTIONS.map((option) => {
              const Icon = option.icon;
              const active = tone === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setTone(option.value)}
                  className={cn(
                    "flex flex-col items-start gap-1.5 rounded-2xl border p-3.5 text-left transition",
                    active
                      ? "border-[var(--accent)] bg-[var(--accent)]/6 ring-1 ring-[var(--accent)]/25"
                      : "border-[var(--line)] bg-white/60 hover:border-[var(--accent)]/40",
                  )}
                >
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
                    <Icon className="size-4 text-[var(--accent)]" aria-hidden />
                    <span>{option.label}</span>
                  </div>
                  <span className="text-[11px] leading-snug text-[var(--ink-soft)]">
                    {option.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 标题与文案 */}
        <div className="mt-5 grid gap-4">
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="announcement-title"
                className="text-sm font-semibold text-[var(--ink)]"
              >
                公告标题
              </label>
              <span className="text-xs text-[var(--ink-soft)]">{title.length}/80</span>
            </div>
            <input
              id="announcement-title"
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：群成员核验通知"
              className="mt-1.5 w-full rounded-2xl border border-[var(--line)] bg-white/75 px-4 py-2.5 text-sm outline-none transition focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="announcement-banner"
                className="text-sm font-semibold text-[var(--ink)]"
              >
                顶部横幅精简文案（选填）
              </label>
              <span className="text-xs text-[var(--ink-soft)]">{bannerText.length}/160</span>
            </div>
            <input
              id="announcement-banner"
              value={bannerText}
              maxLength={160}
              onChange={(e) => setBannerText(e.target.value)}
              placeholder="留空时自动展示公告标题或正文第一行"
              className="mt-1.5 w-full rounded-2xl border border-[var(--line)] bg-white/75 px-4 py-2.5 text-sm outline-none transition focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="announcement-content"
                className="text-sm font-semibold text-[var(--ink)]"
              >
                公告正文（支持多行换行）
              </label>
              <span className="text-xs text-[var(--ink-soft)]">{content.length}/2000</span>
            </div>
            <textarea
              id="announcement-content"
              rows={6}
              maxLength={2000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="填写详细通知内容，将在进站弹窗或点击横幅「查看详情」时完整展示。"
              className="mt-1.5 w-full rounded-2xl border border-[var(--line)] bg-white/75 px-4 py-3 text-sm leading-relaxed outline-none transition focus:border-[var(--accent)]"
            />
          </div>
        </div>

        {/* 行为控制 */}
        <div className="mt-5 grid gap-2.5 rounded-2xl border border-[var(--line)]/80 bg-[#f8f3eb]/70 p-4">
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--ink)]">
            <input
              type="checkbox"
              checked={dismissible}
              onChange={(e) => setDismissible(e.target.checked)}
              className="mt-1 size-4 accent-[#c25934]"
            />
            <span>
              <span className="font-medium">允许用户关闭横幅并记住已读</span>
              <span className="block text-xs text-[var(--ink-soft)]">
                取消勾选后顶部横幅不可关闭，弹窗仅在当前浏览器会话内收起。
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--ink)]">
            <input
              type="checkbox"
              checked={republish}
              onChange={(e) => setRepublish(e.target.checked)}
              className="mt-1 size-4 accent-[#c25934]"
            />
            <span>
              <span className="inline-flex items-center gap-1 font-medium">
                <RefreshCw className="size-3.5 text-[var(--accent)]" aria-hidden />
                保存时递增版本号（v{version} → v{version + 1}）
              </span>
              <span className="block text-xs text-[var(--ink-soft)]">
                勾选后，之前已点过关闭的用户也会重新看到更新后的横幅与弹窗。
              </span>
            </span>
          </label>
        </div>

        {/* 操作栏 */}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={isPending}
            onClick={() => startTransition(() => submitUpdate())}
            className="inline-flex items-center gap-2 rounded-full bg-[#c25934] px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#ad4c2a] disabled:opacity-60"
          >
            {isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            {isPending ? "保存中..." : enabled ? "保存并发布" : "保存配置"}
          </button>

          {enabled ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                startTransition(() =>
                  submitUpdate({ enabled: false, republish: false }),
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white/80 px-4 py-2.5 text-sm font-medium text-[var(--ink)] transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60"
            >
              <PowerOff className="size-4" aria-hidden />
              <span>一键关闭公告</span>
            </button>
          ) : null}

          {savedNotice ? (
            <span className="text-sm font-medium text-emerald-700">{savedNotice}</span>
          ) : null}
          {error ? <span className="text-sm font-medium text-rose-600">{error}</span> : null}
        </div>
      </div>

      {/* 右侧实时预览 */}
      <div className="flex flex-col gap-5">
        <div className="studio-card rounded-[1.8rem] p-5 md:p-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-[var(--ink)]">前台实时预览</h3>
              <p className="mt-0.5 text-xs text-[var(--ink-soft)]">
                后台页面本身不会弹出公告，可在这里直接查看前台实际效果。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPreviewModalOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--line)] bg-white/80 px-3.5 py-2 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]/50 hover:text-[#c25934]"
            >
              <Eye className="size-3.5" aria-hidden />
              <span>预览弹窗</span>
            </button>
          </div>

          <div className="mt-4 space-y-4">
            <div>
              <div className="mb-2 text-xs font-medium text-[var(--ink-soft)]">
                顶部横幅样式 {showBanner ? "（已启用）" : "（当前未勾选）"}
              </div>
              <div className={cn(!showBanner && "opacity-45")}>
                <AnnouncementBannerView
                  announcement={previewConfig}
                  preview
                  onOpenDetail={() => setPreviewModalOpen(true)}
                />
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--line)]/80 bg-[#f8f3eb]/75 p-4 text-xs leading-relaxed text-[var(--ink-soft)]">
              <p className="font-semibold text-[var(--ink)]">展示机制说明</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                <li>横幅与弹窗独立记录关闭状态，互不干扰。</li>
                <li>修改文案时保持勾选「递增版本号」，所有用户都会立即看到新版公告。</li>
                <li>公告仅在前台页面（首页、登录/注册、生图工作台等）展示，不干扰管理后台操作。</li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {previewModalOpen ? (
        <AnnouncementModalView
          announcement={previewConfig}
          onClose={() => setPreviewModalOpen(false)}
        />
      ) : null}
    </div>
  );
}
