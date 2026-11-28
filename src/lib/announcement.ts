import { z } from "zod";

export const ANNOUNCEMENT_TONES = ["info", "warning", "danger"] as const;
export type AnnouncementTone = (typeof ANNOUNCEMENT_TONES)[number];

export type SiteAnnouncementConfigDTO = {
  enabled: boolean;
  showBanner: boolean;
  showModal: boolean;
  tone: AnnouncementTone;
  title: string;
  bannerText: string;
  content: string;
  dismissible: boolean;
  version: number;
  updatedAt: string | null;
};

export const DEFAULT_SITE_ANNOUNCEMENT: SiteAnnouncementConfigDTO = {
  enabled: false,
  showBanner: true,
  showModal: true,
  tone: "warning",
  title: "",
  bannerText: "",
  content: "",
  dismissible: true,
  version: 1,
  updatedAt: null,
};

export const updateSiteAnnouncementSchema = z
  .object({
    enabled: z.boolean(),
    showBanner: z.boolean(),
    showModal: z.boolean(),
    tone: z.enum(ANNOUNCEMENT_TONES),
    title: z.string().trim().max(80, "公告标题不能超过 80 字"),
    bannerText: z.string().trim().max(160, "横幅精简文案不能超过 160 字").default(""),
    content: z.string().trim().max(2000, "公告正文不能超过 2000 字"),
    dismissible: z.boolean(),
    republish: z.boolean().optional().default(false),
  })
  .superRefine((data, ctx) => {
    if (!data.enabled) return;
    if (!data.showBanner && !data.showModal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "启用公告时，请至少开启「顶部横幅」或「进站弹窗」之一",
        path: ["showBanner"],
      });
    }
    if (!data.title && !data.content && !data.bannerText) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "启用公告时，请填写公告标题或正文内容",
        path: ["content"],
      });
    }
  });

export type UpdateSiteAnnouncementInput = z.infer<typeof updateSiteAnnouncementSchema>;

export function normalizeAnnouncementTone(raw: string | null | undefined): AnnouncementTone {
  if (raw === "info" || raw === "warning" || raw === "danger") {
    return raw;
  }
  return "warning";
}

export function isAnnouncementActive(
  config: Pick<
    SiteAnnouncementConfigDTO,
    "enabled" | "showBanner" | "showModal" | "title" | "bannerText" | "content"
  >,
): boolean {
  if (!config.enabled) return false;
  if (!config.showBanner && !config.showModal) return false;
  return Boolean(
    config.title.trim() || config.content.trim() || config.bannerText.trim(),
  );
}

export function resolveAnnouncementBannerText(
  config: Pick<SiteAnnouncementConfigDTO, "title" | "bannerText" | "content">,
): string {
  const banner = config.bannerText.trim();
  if (banner) return banner;
  const title = config.title.trim();
  if (title) return title;
  const firstLine =
    config.content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? "";
  return firstLine.length > 120 ? `${firstLine.slice(0, 117)}...` : firstLine;
}

export function hasExpandedAnnouncementDetail(
  config: Pick<SiteAnnouncementConfigDTO, "title" | "bannerText" | "content">,
): boolean {
  const content = config.content.trim();
  if (!content) return false;
  const bannerLine = resolveAnnouncementBannerText(config);
  return content !== bannerLine || content.includes("\n");
}

export function formatAnnouncementModeBadge(
  config: Pick<SiteAnnouncementConfigDTO, "enabled" | "showBanner" | "showModal" | "version">,
): string {
  if (!config.enabled) return "未启用";
  const modes: string[] = [];
  if (config.showBanner) modes.push("横幅");
  if (config.showModal) modes.push("弹窗");
  if (modes.length === 0) return "未启用";
  return `已发布 · ${modes.join("+")} v${config.version}`;
}
