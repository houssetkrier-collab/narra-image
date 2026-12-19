import { describe, expect, it } from "vitest";

import {
  buildH3CreateJobPayload,
  filterAllowedH3Presets,
  formatPromptAssetTag,
  getPresetByName,
  H3_DEFAULT_PRESETS,
  resolveEquivalentPreset,
  type H3PresetInfo,
} from "@/lib/h3-video/catalog";

describe("H3 video catalog (15s + 30s) & payload builder", () => {
  it("filters upstream presets down to 15s and 30s portrait/landscape and locks durations", () => {
    const upstream: H3PresetInfo[] = [
      {
        name: "reference",
        label: "贴合参考图",
        family: "direct",
        group: "basic",
        inputKind: "text",
        maxImages: 8,
        maxRefVideos: 3,
        maxRefAudios: 3,
        defaultSeconds: 8,
        durations: [2, 4, 8],
        available: true,
        description: "",
      },
      {
        name: "plus_30_portrait",
        label: "30 秒竖屏",
        family: "recipe",
        group: "long",
        inputKind: "text",
        maxImages: 9,
        maxRefVideos: 3,
        maxRefAudios: 3,
        defaultSeconds: 30,
        durations: [30],
        width: 672,
        height: 1184,
        available: true,
        description: "",
      },
      {
        name: "standard",
        label: "15 秒",
        family: "recipe",
        group: "long",
        inputKind: "text",
        maxImages: 7,
        maxRefVideos: 3,
        maxRefAudios: 3,
        defaultSeconds: 15,
        durations: [2, 3, 4, 8, 15],
        width: 1344,
        height: 768,
        available: true,
        description: "",
      },
      {
        name: "upscale",
        label: "超分",
        family: "upscale",
        group: "tools",
        inputKind: "video",
        maxImages: 0,
        maxRefVideos: 0,
        maxRefAudios: 0,
        defaultSeconds: 8,
        durations: [],
        available: true,
        description: "",
      },
    ];

    const filtered = filterAllowedH3Presets(upstream);
    expect(filtered.map((p) => p.name)).toEqual(["standard", "plus_30_portrait"]);
    expect(filtered[0].durations).toEqual([15]);
    expect(filtered[0].label).toBe("15 秒横屏");
    expect(filtered[1].durations).toEqual([30]);
    expect(filtered[1].label).toBe("30 秒竖屏");
  });

  it("deduplicates 15s aliases and prefers the available preset", () => {
    const standard = getPresetByName(H3_DEFAULT_PRESETS, "standard")!;
    const availableAlias = { ...standard, name: "easy_15" };
    const unavailableStandard = { ...standard, available: false };

    expect(filterAllowedH3Presets([standard, availableAlias])).toEqual([
      expect.objectContaining({ name: "standard", available: true }),
    ]);
    expect(filterAllowedH3Presets([unavailableStandard, availableAlias])).toEqual([
      expect.objectContaining({ name: "easy_15", available: true }),
    ]);
    expect(filterAllowedH3Presets([availableAlias, unavailableStandard])).toEqual([
      expect.objectContaining({ name: "easy_15", available: true }),
    ]);
  });

  it("builds standard 15s payload with locked duration and omits width/height", () => {
    const preset = getPresetByName(H3_DEFAULT_PRESETS, "standard")!;
    const result = buildH3CreateJobPayload(
      {
        modeName: "standard",
        prompt: "@图片1 中的少女在雨夜霓虹街角回头",
        width: 1920,
        height: 1080,
        seconds: 4,
        images: ["abc12345.jpg"],
        refVideos: ["vid12345.mp4"],
        refAudios: ["aud12345.mp3"],
      },
      preset,
    );

    expect(result.modeKind).toBe("preset");
    expect(result.payload).toEqual({
      preset: "standard",
      prompt: "@图片1 中的少女在雨夜霓虹街角回头",
      images: ["abc12345.jpg"],
      ref_videos: ["vid12345.mp4"],
      ref_audios: ["aud12345.mp3"],
      seconds: 15,
    });
    expect(result.normalized.width).toBe(1344);
    expect(result.normalized.height).toBe(768);
  });

  it("builds plus_30_portrait payload with 30s fixed duration and up to 9 images", () => {
    const preset = getPresetByName(H3_DEFAULT_PRESETS, "plus_30_portrait")!;
    const result = buildH3CreateJobPayload(
      {
        modeName: "plus_30_portrait",
        prompt: "海边黄昏长镜头",
        images: ["a1.jpg", "a2.jpg", "a3.jpg"],
      },
      preset,
    );

    expect(result.payload.preset).toBe("plus_30_portrait");
    expect(result.payload.seconds).toBe(30);
    expect(result.payload.width).toBeUndefined();
    expect(result.payload.height).toBeUndefined();
    expect(result.normalized.width).toBe(672);
    expect(result.normalized.height).toBe(1184);
  });

  it("rejects invalid asset refs and over-limit images", () => {
    const preset = getPresetByName(H3_DEFAULT_PRESETS, "standard")!;
    expect(() =>
      buildH3CreateJobPayload(
        {
          modeName: "standard",
          prompt: "测试画面",
          images: ["https://evil.example/a.jpg"],
        },
        preset,
      ),
    ).toThrow("标识格式无效");

    expect(() =>
      buildH3CreateJobPayload(
        {
          modeName: "standard",
          prompt: "测试画面",
          images: ["a1.jpg", "a2.jpg", "a3.jpg", "a4.jpg", "a5.jpg", "a6.jpg", "a7.jpg", "a8.jpg"],
        },
        preset,
      ),
    ).toThrow("参考图最多支持 7 个");
  });

  it("formats prompt asset tags properly", () => {
    expect(formatPromptAssetTag({ family: "recipe" }, "image", 1)).toBe("@图片1");
    expect(formatPromptAssetTag({ family: "recipe" }, "video", 2)).toBe("@视频2");
    expect(formatPromptAssetTag({ family: "recipe" }, "audio", 1)).toBe("@音频1");
  });

  it("enforces upscale height allowlist, rejects NaN dimensions, and maps alias presets", () => {
    const upscalePreset: H3PresetInfo = {
      name: "upscale",
      label: "超分",
      family: "upscale",
      group: "tools",
      inputKind: "video",
      maxImages: 0,
      maxRefVideos: 0,
      maxRefAudios: 0,
      defaultSeconds: 8,
      durations: [],
      heights: [480, 720, 1080],
      available: true,
      description: "",
    };
    expect(() =>
      buildH3CreateJobPayload({ modeName: "upscale", video: "vid_123.mp4", height: 600 }, upscalePreset),
    ).toThrow("480 / 720 / 1080");

    const directPreset: H3PresetInfo = {
      name: "reference",
      label: "直出",
      family: "direct",
      group: "basic",
      inputKind: "text",
      maxImages: 2,
      maxRefVideos: 0,
      maxRefAudios: 0,
      defaultSeconds: 8,
      durations: [8],
      available: true,
      description: "",
    };
    expect(() =>
      buildH3CreateJobPayload({ modeName: "reference", prompt: "雨夜霓虹", width: Number.NaN, height: 768 }, directPreset),
    ).toThrow("画幅宽高");

    expect(resolveEquivalentPreset(H3_DEFAULT_PRESETS, "easy_15")?.name).toBe("standard");
    expect(resolveEquivalentPreset(H3_DEFAULT_PRESETS, "dmad_30_portrait")?.name).toBe("plus_30_portrait");
  });
});
