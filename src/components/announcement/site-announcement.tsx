"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertTriangle, Megaphone, ShieldAlert, X } from "lucide-react";

import {
  hasExpandedAnnouncementDetail,
  isAnnouncementActive,
  resolveAnnouncementBannerText,
  type AnnouncementTone,
  type SiteAnnouncementConfigDTO,
} from "@/lib/announcement";
import { cn } from "@/lib/utils";

const BANNER_DISMISS_STORAGE_KEY = "narra_site_announcement_banner_v";
const MODAL_DISMISS_STORAGE_KEY = "narra_site_announcement_modal_v";
const MODAL_SESSION_DISMISS_KEY = "narra_site_announcement_modal_session_v";

const TONE_META: Record<
  AnnouncementTone,
  {
    badge: string;
    bannerBg: string;
    badgeClass: string;
    iconClass: string;
    modalAccentBar: string;
    modalIconWrap: string;
    Icon: typeof Megaphone;
  }
> = {
  info: {
    badge: "站点公告",
    bannerBg: "border-[#cbbca8]/80 bg-[#f3ece0]/95 text-[#2a1f16]",
    badgeClass: "bg-[#2a1f16] text-[#faf5ed]",
    iconClass: "text-[#7a5b42]",
    modalAccentBar: "from-[#8f6a4b] via-[#c25934] to-[#e19d74]",
    modalIconWrap: "bg-[#f3e6d6] text-[#7a5032]",
    Icon: Megaphone,
  },
  warning: {
    badge: "重要提醒",
    bannerBg: "border-[#d9643a]/30 bg-[#fbf0e4]/96 text-[#381d0f]",
    badgeClass: "bg-[#c25934] text-white",
    iconClass: "text-[#c25934]",
    modalAccentBar: "from-[#c25934] via-[#d9643a] to-[#ebb084]",
    modalIconWrap: "bg-[#f9e3d8] text-[#c25934]",
    Icon: AlertTriangle,
  },
  danger: {
    badge: "紧急公告",
    bannerBg: "border-rose-500/30 bg-[#fcece9]/96 text-[#451313]",
    badgeClass: "bg-rose-600 text-white",
    iconClass: "text-rose-600",
    modalAccentBar: "from-rose-600 via-rose-500 to-amber-500",
    modalIconWrap: "bg-rose-100 text-rose-600",
    Icon: ShieldAlert,
  },
};

function readStorage(storage: Storage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(storage: Storage | null, key: string, value: string) {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // 忽略隐私模式或存储受限错误
  }
}

function formatUpdatedAt(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

type AnnouncementBannerViewProps = {
  announcement: SiteAnnouncementConfigDTO;
  onDismiss?: () => void;
  onOpenDetail?: () => void;
  preview?: boolean;
};

export function AnnouncementBannerView({
  announcement,
  onDismiss,
  onOpenDetail,
  preview = false,
}: AnnouncementBannerViewProps) {
  const tone = TONE_META[announcement.tone];
  const Icon = tone.Icon;
  const bannerText = resolveAnnouncementBannerText(announcement);
  const canExpand = hasExpandedAnnouncementDetail(announcement) && Boolean(onOpenDetail);

  return (
    <div
      role="region"
      aria-label="站点公告"
      className={cn(
        "relative w-full border-b backdrop-blur-md",
        !preview && "z-[45]",
        preview && "rounded-2xl border shadow-sm",
        tone.bannerBg,
      )}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5 text-xs sm:px-6 sm:text-sm">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide",
              tone.badgeClass,
            )}
          >
            <Icon className="size-3.5" aria-hidden />
            <span>{tone.badge}</span>
          </span>
          <p className="min-w-0 flex-1 truncate font-medium leading-snug" title={bannerText}>
            {bannerText}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canExpand ? (
            <button
              type="button"
              onClick={onOpenDetail}
              className="rounded-full border border-current/20 bg-white/55 px-2.5 py-1 text-xs font-semibold transition hover:bg-white/90"
            >
              查看详情
            </button>
          ) : null}

          {announcement.dismissible && onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="关闭站点公告横幅"
              className="inline-flex size-7 items-center justify-center rounded-full text-current/70 transition hover:bg-black/5 hover:text-current"
            >
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

type AnnouncementModalViewProps = {
  announcement: SiteAnnouncementConfigDTO;
  onClose: () => void;
};

export function AnnouncementModalView({
  announcement,
  onClose,
}: AnnouncementModalViewProps) {
  const tone = TONE_META[announcement.tone];
  const Icon = tone.Icon;
  const heading = announcement.title.trim() || tone.badge;
  const bodyText = announcement.content.trim() || resolveAnnouncementBannerText(announcement);
  const updatedText = formatUpdatedAt(announcement.updatedAt);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="site-announcement-modal-title"
    >
      <div
        className="absolute inset-0 bg-[#21170f]/45 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden
      />

      <div className="relative z-10 w-full max-w-lg overflow-hidden rounded-[1.6rem] border border-[var(--line)] bg-[#fffcf7]/96 shadow-[0_28px_80px_rgba(33,23,15,0.24)] backdrop-blur-xl">
        <div className={cn("h-1.5 w-full bg-gradient-to-r", tone.modalAccentBar)} />

        <div className="p-6 sm:p-7">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <span
                className={cn(
                  "flex size-11 shrink-0 items-center justify-center rounded-2xl",
                  tone.modalIconWrap,
                )}
              >
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                      tone.badgeClass,
                    )}
                  >
                    {tone.badge}
                  </span>
                  {updatedText ? (
                    <span className="text-xs text-[var(--ink-soft)]">更新于 {updatedText}</span>
                  ) : null}
                </div>
                <h2
                  id="site-announcement-modal-title"
                  className="mt-2 text-lg font-semibold leading-snug text-[var(--ink)] sm:text-xl"
                >
                  {heading}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭公告弹窗"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-[var(--ink-soft)] transition hover:bg-black/5 hover:text-[var(--ink)]"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>

          <div className="mt-4 max-h-[52vh] overflow-y-auto rounded-2xl border border-[var(--line)]/80 bg-[#f8f3eb]/80 px-4 py-3.5 text-sm leading-7 whitespace-pre-line break-words text-[#33251a]">
            {bodyText}
          </div>

          <div className="mt-5 flex items-center justify-between gap-3">
            <span className="text-xs text-[var(--ink-soft)]">
              {announcement.dismissible
                ? "点击确认后，本版公告将不再自动弹出"
                : "本条为必读公告，刷新后仍会保留提醒"}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#c25934] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#ad4c2a]"
            >
              我知道了
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SiteAnnouncement() {
  const pathname = usePathname();
  if (pathname?.startsWith("/admin")) return null;
  return <PublicAnnouncement pathname={pathname} />;
}

function PublicAnnouncement({ pathname }: { pathname: string | null }) {
  const [announcement, setAnnouncement] = useState<SiteAnnouncementConfigDTO | null>(null);
  const [bannerVisible, setBannerVisible] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadAnnouncement() {
      try {
        const response = await fetch("/api/announcement", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const payload = (await response.json()) as {
          data?: SiteAnnouncementConfigDTO | null;
        };
        if (controller.signal.aborted) return;
        const next = payload.data ?? null;
        if (!next || !isAnnouncementActive(next)) {
          setAnnouncement(null);
          setBannerVisible(false);
          setModalVisible(false);
          return;
        }

        const versionStr = String(next.version);
        const bannerDismissed =
          next.dismissible &&
          readStorage(window.localStorage, BANNER_DISMISS_STORAGE_KEY) === versionStr;
        const modalDismissed = next.dismissible
          ? readStorage(window.localStorage, MODAL_DISMISS_STORAGE_KEY) === versionStr
          : readStorage(window.sessionStorage, MODAL_SESSION_DISMISS_KEY) === versionStr;

        setAnnouncement(next);
        setBannerVisible(next.showBanner && !bannerDismissed);
        setModalVisible(next.showModal && !modalDismissed);
      } catch {
        // 公告加载失败不阻断页面正常渲染
      }
    }

    void loadAnnouncement();
    return () => {
      controller.abort();
    };
  }, [pathname]);

  if (!announcement || !isAnnouncementActive(announcement)) {
    return null;
  }

  function handleDismissBanner() {
    if (!announcement) return;
    if (announcement.dismissible) {
      writeStorage(window.localStorage, BANNER_DISMISS_STORAGE_KEY, String(announcement.version));
    }
    setBannerVisible(false);
  }

  function handleCloseModal() {
    if (!announcement) return;
    const versionStr = String(announcement.version);
    if (announcement.dismissible) {
      writeStorage(window.localStorage, MODAL_DISMISS_STORAGE_KEY, versionStr);
    } else {
      writeStorage(window.sessionStorage, MODAL_SESSION_DISMISS_KEY, versionStr);
    }
    setModalVisible(false);
  }

  return (
    <>
      {bannerVisible ? (
        <AnnouncementBannerView
          announcement={announcement}
          onDismiss={announcement.dismissible ? handleDismissBanner : undefined}
          onOpenDetail={() => setModalVisible(true)}
        />
      ) : null}

      {modalVisible ? (
        <AnnouncementModalView announcement={announcement} onClose={handleCloseModal} />
      ) : null}
    </>
  );
}
