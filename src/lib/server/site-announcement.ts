import "server-only";

import {
  DEFAULT_SITE_ANNOUNCEMENT,
  isAnnouncementActive,
  normalizeAnnouncementTone,
  updateSiteAnnouncementSchema,
  type SiteAnnouncementConfigDTO,
} from "@/lib/announcement";
import { db } from "@/lib/db";

function toDTO(row: {
  enabled: boolean;
  showBanner: boolean;
  showModal: boolean;
  tone: string;
  title: string;
  bannerText: string;
  content: string;
  dismissible: boolean;
  version: number;
  updatedAt: Date;
}): SiteAnnouncementConfigDTO {
  return {
    enabled: row.enabled,
    showBanner: row.showBanner,
    showModal: row.showModal,
    tone: normalizeAnnouncementTone(row.tone),
    title: row.title,
    bannerText: row.bannerText,
    content: row.content,
    dismissible: row.dismissible,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getSiteAnnouncementConfig(): Promise<SiteAnnouncementConfigDTO> {
  const row = await db.siteAnnouncementConfig.findUnique({
    where: { scope: "default" },
  });
  if (!row) {
    return { ...DEFAULT_SITE_ANNOUNCEMENT };
  }
  return toDTO(row);
}

export async function getPublicSiteAnnouncement(): Promise<SiteAnnouncementConfigDTO | null> {
  const config = await getSiteAnnouncementConfig();
  if (!isAnnouncementActive(config)) {
    return null;
  }
  return config;
}

export async function updateSiteAnnouncementConfig(
  input: unknown,
  updatedById?: string | null,
): Promise<SiteAnnouncementConfigDTO> {
  const parsed = updateSiteAnnouncementSchema.parse(input);

  const row = await db.$transaction(async (tx) => {
    const current = await tx.siteAnnouncementConfig.findUnique({
      where: { scope: "default" },
    });
    const nextVersion = current
      ? parsed.republish
        ? current.version + 1
        : current.version
      : 1;

    return tx.siteAnnouncementConfig.upsert({
      where: { scope: "default" },
      create: {
        scope: "default",
        enabled: parsed.enabled,
        showBanner: parsed.showBanner,
        showModal: parsed.showModal,
        tone: parsed.tone,
        title: parsed.title,
        bannerText: parsed.bannerText,
        content: parsed.content,
        dismissible: parsed.dismissible,
        version: nextVersion,
        updatedById: updatedById ?? null,
      },
      update: {
        enabled: parsed.enabled,
        showBanner: parsed.showBanner,
        showModal: parsed.showModal,
        tone: parsed.tone,
        title: parsed.title,
        bannerText: parsed.bannerText,
        content: parsed.content,
        dismissible: parsed.dismissible,
        version: nextVersion,
        updatedById: updatedById ?? null,
      },
    });
  });

  return toDTO(row);
}
