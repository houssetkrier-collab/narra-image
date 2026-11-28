import { describe, expect, it } from "vitest";

import {
  formatAnnouncementModeBadge,
  hasExpandedAnnouncementDetail,
  isAnnouncementActive,
  normalizeAnnouncementTone,
  resolveAnnouncementBannerText,
  updateSiteAnnouncementSchema,
} from "@/lib/announcement";

describe("site announcement schema and helpers", () => {
  it("accepts a valid dual-mode enabled announcement", () => {
    const parsed = updateSiteAnnouncementSchema.parse({
      enabled: true,
      showBanner: true,
      showModal: true,
      tone: "warning",
      title: "群成员核验通知",
      bannerText: "请在活动开始前完成报名",
      content: "第一行说明\n第二行说明",
      dismissible: true,
      republish: true,
    });

    expect(parsed.enabled).toBe(true);
    expect(parsed.showBanner).toBe(true);
    expect(parsed.showModal).toBe(true);
    expect(parsed.republish).toBe(true);
  });

  it("rejects enabling announcement when both banner and modal are disabled", () => {
    const result = updateSiteAnnouncementSchema.safeParse({
      enabled: true,
      showBanner: false,
      showModal: false,
      tone: "info",
      title: "通知",
      bannerText: "",
      content: "正文",
      dismissible: true,
    });
    expect(result.success).toBe(false);
  });

  it("rejects enabling announcement with empty title, bannerText and content", () => {
    const result = updateSiteAnnouncementSchema.safeParse({
      enabled: true,
      showBanner: true,
      showModal: false,
      tone: "danger",
      title: "   ",
      bannerText: " ",
      content: "\n  ",
      dismissible: true,
    });
    expect(result.success).toBe(false);
  });

  it("allows disabling announcement even when text is empty", () => {
    const result = updateSiteAnnouncementSchema.safeParse({
      enabled: false,
      showBanner: false,
      showModal: false,
      tone: "info",
      title: "",
      bannerText: "",
      content: "",
      dismissible: true,
    });
    expect(result.success).toBe(true);
  });

  it("resolves banner text in priority order: bannerText > title > content first line", () => {
    expect(
      resolveAnnouncementBannerText({
        title: "标题",
        bannerText: "自定义横幅",
        content: "正文首行\n第二行",
      }),
    ).toBe("自定义横幅");

    expect(
      resolveAnnouncementBannerText({
        title: "标题",
        bannerText: "",
        content: "正文首行\n第二行",
      }),
    ).toBe("标题");

    expect(
      resolveAnnouncementBannerText({
        title: "",
        bannerText: "",
        content: "\n正文首行\n第二行",
      }),
    ).toBe("正文首行");
  });

  it("detects expanded detail, active state, tone fallback, and mode badge", () => {
    expect(
      hasExpandedAnnouncementDetail({
        title: "短标题",
        bannerText: "短横幅",
        content: "详细正文内容",
      }),
    ).toBe(true);

    expect(
      hasExpandedAnnouncementDetail({
        title: "",
        bannerText: "一样的内容",
        content: "一样的内容",
      }),
    ).toBe(false);

    expect(
      isAnnouncementActive({
        enabled: true,
        showBanner: true,
        showModal: false,
        title: "公告",
        bannerText: "",
        content: "",
      }),
    ).toBe(true);

    expect(
      isAnnouncementActive({
        enabled: false,
        showBanner: true,
        showModal: true,
        title: "公告",
        bannerText: "",
        content: "正文",
      }),
    ).toBe(false);

    expect(normalizeAnnouncementTone("invalid")).toBe("warning");
    expect(normalizeAnnouncementTone("danger")).toBe("danger");

    expect(
      formatAnnouncementModeBadge({
        enabled: true,
        showBanner: true,
        showModal: true,
        version: 3,
      }),
    ).toBe("已发布 · 横幅+弹窗 v3");
    expect(
      formatAnnouncementModeBadge({
        enabled: false,
        showBanner: true,
        showModal: true,
        version: 3,
      }),
    ).toBe("未启用");
  });
});
