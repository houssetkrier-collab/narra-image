export type H3PresetFamily = "direct" | "recipe" | "upscale" | "motion" | "template";

export type H3PresetGroup = "basic" | "long" | "template" | "tools";

export type H3PresetInfo = {
  name: string;
  label: string;
  family: H3PresetFamily;
  group: H3PresetGroup;
  inputKind: "text" | "video";
  maxImages: number;
  maxRefVideos: number;
  maxRefAudios: number;
  defaultSeconds: number;
  durations: number[];
  width?: number;
  height?: number;
  canvasWidth?: number;
  canvasHeight?: number;
  heights?: number[];
  available: boolean;
  description: string;
};

export type H3SizeOption = {
  label: string;
  width: number;
  height: number;
};

export const H3_DIRECT_SIZE_OPTIONS: H3SizeOption[] = [
  { label: "横屏 1344×768（推荐 16:9）", width: 1344, height: 768 },
  { label: "竖屏 768×1344（推荐 9:16）", width: 768, height: 1344 },
  { label: "横屏 1280×736（720p）", width: 1280, height: 736 },
  { label: "竖屏 736×1280（720p）", width: 736, height: 1280 },
  { label: "方形 960×960（1:1）", width: 960, height: 960 },
  { label: "轻量横屏 1024×576", width: 1024, height: 576 },
  { label: "轻量竖屏 576×1024", width: 576, height: 1024 },
];

export const H3_DEFAULT_PRESETS: H3PresetInfo[] = [
  {
    name: "standard",
    label: "15 秒横屏",
    family: "recipe",
    group: "long",
    inputKind: "text",
    maxImages: 7,
    maxRefVideos: 3,
    maxRefAudios: 3,
    defaultSeconds: 15,
    durations: [15],
    width: 1344,
    height: 768,
    canvasWidth: 1344,
    canvasHeight: 768,
    available: true,
    description: "1344×768 满血 768P 高清 15 秒横屏，画质细腻，支持最多 7 张参考图与音视频参考。",
  },
  {
    name: "standard_portrait",
    label: "15 秒竖屏",
    family: "recipe",
    group: "long",
    inputKind: "text",
    maxImages: 7,
    maxRefVideos: 3,
    maxRefAudios: 3,
    defaultSeconds: 15,
    durations: [15],
    width: 768,
    height: 1344,
    canvasWidth: 768,
    canvasHeight: 1344,
    available: true,
    description: "768×1344 满血 768P 高清 15 秒竖屏，适合短视频平台，支持最多 7 张参考图与音视频参考。",
  },
  {
    name: "plus_30",
    label: "30 秒横屏",
    family: "recipe",
    group: "long",
    inputKind: "text",
    maxImages: 9,
    maxRefVideos: 3,
    maxRefAudios: 3,
    defaultSeconds: 30,
    durations: [30],
    width: 1184,
    height: 672,
    canvasWidth: 1184,
    canvasHeight: 672,
    available: true,
    description: "1184×672 固定 30 秒横屏完整短片，自带多镜头切换，支持最多 9 张参考图与音视频参考。",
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
    canvasWidth: 672,
    canvasHeight: 1184,
    available: true,
    description: "672×1184 固定 30 秒竖屏完整短片，自带多镜头切换，支持最多 9 张参考图与音视频参考。",
  },
];

const PRESET_ORDER_MAP: Record<string, { order: number; label: string; fixedSeconds: number; description: string }> = {
  standard: {
    order: 0,
    label: "15 秒横屏",
    fixedSeconds: 15,
    description: "1344×768 满血 768P 高清 15 秒横屏，画质细腻，支持最多 7 张参考图与音视频参考。",
  },
  easy_15: {
    order: 0,
    label: "15 秒横屏",
    fixedSeconds: 15,
    description: "1344×768 满血 768P 高清 15 秒横屏，画质细腻，支持最多 7 张参考图与音视频参考。",
  },
  standard_portrait: {
    order: 1,
    label: "15 秒竖屏",
    fixedSeconds: 15,
    description: "768×1344 满血 768P 高清 15 秒竖屏，适合短视频平台，支持最多 7 张参考图与音视频参考。",
  },
  easy_15_portrait: {
    order: 1,
    label: "15 秒竖屏",
    fixedSeconds: 15,
    description: "768×1344 满血 768P 高清 15 秒竖屏，适合短视频平台，支持最多 7 张参考图与音视频参考。",
  },
  plus_30: {
    order: 2,
    label: "30 秒横屏",
    fixedSeconds: 30,
    description: "1184×672 固定 30 秒横屏完整短片，自带多镜头切换，支持最多 9 张参考图与音视频参考。",
  },
  dmad_30: {
    order: 2,
    label: "30 秒横屏",
    fixedSeconds: 30,
    description: "1184×672 固定 30 秒横屏完整短片，自带多镜头切换，支持最多 9 张参考图与音视频参考。",
  },
  plus_30_portrait: {
    order: 3,
    label: "30 秒竖屏",
    fixedSeconds: 30,
    description: "672×1184 固定 30 秒竖屏完整短片，自带多镜头切换，支持最多 9 张参考图与音视频参考。",
  },
  dmad_30_portrait: {
    order: 3,
    label: "30 秒竖屏",
    fixedSeconds: 30,
    description: "672×1184 固定 30 秒竖屏完整短片，自带多镜头切换，支持最多 9 张参考图与音视频参考。",
  },
};

export const H3_UPLOAD_MAX_BYTES = {
  image: 20 * 1024 * 1024,
  video: 64 * 1024 * 1024,
  audio: 40 * 1024 * 1024,
} as const;

export type H3UploadKind = keyof typeof H3_UPLOAD_MAX_BYTES;

export function filterAllowedH3Presets(presets: readonly H3PresetInfo[]): H3PresetInfo[] {
  const dedupedByOrder = new Map<number, H3PresetInfo>();

  for (const item of presets) {
    if (!Object.hasOwn(PRESET_ORDER_MAP, item.name)) continue;
    const meta = PRESET_ORDER_MAP[item.name];
    const normalized: H3PresetInfo = {
      ...item,
      label: meta.label,
      group: "long" as const,
      defaultSeconds: meta.fixedSeconds,
      durations: [meta.fixedSeconds],
      description: meta.description,
    };
    const existing = dedupedByOrder.get(meta.order);
    if (!existing || (!existing.available && normalized.available)) {
      dedupedByOrder.set(meta.order, normalized);
    }
  }

  const filtered = Array.from(dedupedByOrder.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, preset]) => preset);

  return filtered.length > 0 ? filtered : H3_DEFAULT_PRESETS;
}

export type H3VideoJobStatus =
  | "submitting"
  | "pending"
  | "running"
  | "persisting"
  | "done"
  | "failed"
  | "cancelled";

export type H3VideoJobDTO = {
  id: string;
  h3JobId: string | null;
  modeKind: "preset" | "workflow";
  modeName: string;
  modeLabel: string;
  prompt: string;
  width: number | null;
  height: number | null;
  seconds: number | null;
  samplerSteps: number | null;
  interpolate: boolean | null;
  status: H3VideoJobStatus;
  progressText: string;
  errorMessage: string | null;
  hasVideo: boolean;
  hasPoster: boolean;
  storageBackend: "r2" | "upstream" | "expired";
  videoUrl: string | null;
  downloadUrl: string | null;
  posterUrl: string | null;
  persistError: string | null;
  assetSummary: {
    images: number;
    refVideos: number;
    refAudios: number;
    hasSourceVideo: boolean;
  };
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
};

export type VideoQuotaSummary = {
  dateKey: string;
  dailyLimit: number;
  dailyUsed: number;
  dailyRemaining: number;
  siteDailyLimit: number;
  siteDailyUsed: number;
  siteDailyRemaining: number | null;
  permanentRemaining: number;
  totalRemaining: number;
  activeCount: number;
  maxActive: number;
};

export type H3VideoAdminConfigDTO = {
  enabled: boolean;
  baseUrl: string;
  hasCardCode: boolean;
  cardCodePreview: string;
  siteDailyLimit: number;
  dailyLimitPerUser: number;
  maxActivePerUser: number;
  r2Endpoint: string;
  r2Bucket: string;
  r2PublicBaseUrl: string;
  r2AccessKeyId: string;
  hasR2Secret: boolean;
  r2Configured: boolean;
  r2Source: "db" | "env" | "none";
  promptAssistEnabled: boolean;
  promptAssistBaseUrl: string;
  promptAssistModel: string;
  hasPromptAssistApiKey: boolean;
  promptAssistApiKeyPreview: string;
  promptAssistSystemPrompt: string;
  promptAssistConfigured: boolean;
  updatedAt: string | null;
};

export type H3CreateJobInput = {
  modeName: string;
  prompt?: string;
  width?: number | null;
  height?: number | null;
  seconds?: number | null;
  samplerSteps?: number | null;
  interpolate?: boolean | null;
  images?: string[];
  refVideos?: string[];
  refAudios?: string[];
  video?: string | null;
};

export type H3UpstreamCreatePayload = {
  preset?: string;
  workflow_id?: string;
  prompt?: string;
  width?: number;
  height?: number;
  seconds?: number;
  sampler_steps?: number;
  interpolate?: boolean;
  images?: string[];
  ref_videos?: string[];
  ref_audios?: string[];
  video?: string;
};

const REF_PATTERN = /^[A-Za-z0-9._-]{3,200}$/;

export function presetGroupFromFamily(family: H3PresetFamily): H3PresetGroup {
  switch (family) {
    case "direct":
      return "basic";
    case "recipe":
      return "long";
    case "template":
      return "template";
    case "upscale":
    case "motion":
      return "tools";
  }
}

export function formatPromptAssetTag(
  preset: Pick<H3PresetInfo, "family">,
  kind: "image" | "video" | "audio",
  oneBasedIndex: number,
): string {
  if (kind === "image") {
    return preset.family === "template"
      ? `<Picture ${oneBasedIndex}>`
      : `@图片${oneBasedIndex}`;
  }
  if (kind === "video") {
    return `@视频${oneBasedIndex}`;
  }
  return `@音频${oneBasedIndex}`;
}

export function getPresetByName(
  presets: readonly H3PresetInfo[],
  name: string,
): H3PresetInfo | undefined {
  return presets.find((item) => item.name === name);
}

export function resolveEquivalentPreset(
  presets: readonly H3PresetInfo[],
  name: string,
): H3PresetInfo | undefined {
  const exact = getPresetByName(presets, name);
  if (exact) return exact;
  if (!Object.hasOwn(PRESET_ORDER_MAP, name)) return undefined;
  const targetOrder = PRESET_ORDER_MAP[name].order;
  return presets.find(
    (item) => Object.hasOwn(PRESET_ORDER_MAP, item.name) && PRESET_ORDER_MAP[item.name].order === targetOrder,
  );
}

function assertValidRefs(refs: string[], fieldLabel: string, maxCount: number) {
  if (refs.length > maxCount) {
    throw new Error(
      maxCount === 0
        ? `当前模式不支持${fieldLabel}`
        : `${fieldLabel}最多支持 ${maxCount} 个`,
    );
  }
  for (const ref of refs) {
    if (!REF_PATTERN.test(ref)) {
      throw new Error(`${fieldLabel}标识格式无效，请重新上传`);
    }
  }
}

export function buildH3CreateJobPayload(
  input: H3CreateJobInput,
  preset: H3PresetInfo,
): {
  modeKind: "preset" | "workflow";
  payload: H3UpstreamCreatePayload;
  normalized: {
    prompt: string;
    width: number | null;
    height: number | null;
    seconds: number | null;
    samplerSteps: number | null;
    interpolate: boolean | null;
    assetSummary: {
      images: number;
      refVideos: number;
      refAudios: number;
      hasSourceVideo: boolean;
    };
  };
} {
  if (!preset.available) {
    throw new Error(`出片方式「${preset.label}」暂时不可用，请切换其他档位`);
  }

  const prompt = (input.prompt ?? "").trim();
  const images = (input.images ?? []).map((item) => item.trim()).filter(Boolean);
  const refVideos = (input.refVideos ?? []).map((item) => item.trim()).filter(Boolean);
  const refAudios = (input.refAudios ?? []).map((item) => item.trim()).filter(Boolean);
  const video = (input.video ?? "").trim();

  assertValidRefs(images, "参考图", preset.maxImages);
  assertValidRefs(refVideos, "参考视频", preset.maxRefVideos);
  assertValidRefs(refAudios, "参考音频", preset.maxRefAudios);
  if (video && !REF_PATTERN.test(video)) {
    throw new Error("源视频标识格式无效，请重新上传");
  }

  const modeKind: "preset" | "workflow" =
    preset.family === "template" ? "workflow" : "preset";
  const payload: H3UpstreamCreatePayload =
    modeKind === "workflow"
      ? { workflow_id: preset.name }
      : { preset: preset.name };

  if (preset.family === "upscale") {
    if (!video) {
      throw new Error("视频超分请先上传一条需要放大的视频");
    }
    const allowedHeights = preset.heights?.length ? preset.heights : [480, 720, 1080];
    const targetHeight = input.height ?? 720;
    if (!Number.isInteger(targetHeight) || targetHeight < 480 || targetHeight > 1080) {
      throw new Error("超分目标清晰度仅支持 480–1080");
    }
    if (!allowedHeights.includes(targetHeight)) {
      throw new Error(`超分目标清晰度仅支持 ${allowedHeights.join(" / ")}`);
    }
    payload.video = video;
    payload.height = targetHeight;
    return {
      modeKind,
      payload,
      normalized: {
        prompt: "",
        width: null,
        height: targetHeight,
        seconds: null,
        samplerSteps: null,
        interpolate: null,
        assetSummary: { images: 0, refVideos: 0, refAudios: 0, hasSourceVideo: true },
      },
    };
  }

  if (preset.family === "motion") {
    if (images.length < 1) {
      throw new Error("动作迁移请先上传 1 张角色图");
    }
    if (!video) {
      throw new Error("动作迁移请先上传 1 段驱动视频");
    }
    const allowedDurations = preset.durations.length ? preset.durations : [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    const seconds = input.seconds ?? preset.defaultSeconds ?? 8;
    if (!allowedDurations.includes(seconds)) {
      throw new Error(`动作迁移时长仅支持 ${allowedDurations[0]}–${allowedDurations[allowedDurations.length - 1]} 秒`);
    }
    payload.images = [images[0]];
    payload.video = video;
    payload.seconds = seconds;
    return {
      modeKind,
      payload,
      normalized: {
        prompt: "",
        width: null,
        height: null,
        seconds,
        samplerSteps: null,
        interpolate: null,
        assetSummary: { images: 1, refVideos: 0, refAudios: 0, hasSourceVideo: true },
      },
    };
  }

  if (prompt.length < 2) {
    throw new Error("请输入至少 2 个字的画面描述提示词");
  }
  payload.prompt = prompt;

  if (preset.name === "tail_frame" && images.length < 1) {
    throw new Error("首尾帧过渡请至少上传 1 张图片（1 张作尾帧，2 张作首帧+尾帧）");
  }

  if (images.length > 0) payload.images = images;
  if (refVideos.length > 0) payload.ref_videos = refVideos;
  if (refAudios.length > 0) payload.ref_audios = refAudios;

  let normalizedSeconds: number | null = null;
  if (preset.durations.length === 1) {
    normalizedSeconds = preset.durations[0];
    payload.seconds = normalizedSeconds;
  } else if (preset.durations.length > 1) {
    const requestedSeconds = input.seconds ?? preset.defaultSeconds;
    if (!preset.durations.includes(requestedSeconds)) {
      throw new Error(
        `「${preset.label}」时长仅支持 ${preset.durations.join(" / ")} 秒`,
      );
    }
    normalizedSeconds = requestedSeconds;
    payload.seconds = requestedSeconds;
  }

  let normalizedWidth: number | null = null;
  let normalizedHeight: number | null = null;
  if (preset.family === "direct") {
    const w = input.width ?? preset.canvasWidth ?? 1344;
    const h = input.height ?? preset.canvasHeight ?? 768;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 256 || h < 256 || Math.max(w, h) > 1440) {
      throw new Error("画幅宽高需在 256–1440 之间，且长边不超过 1440");
    }
    normalizedWidth = w;
    normalizedHeight = h;
    payload.width = w;
    payload.height = h;

    const steps = input.samplerSteps ?? 20;
    if (steps !== 8 && steps !== 20) {
      throw new Error("采样步数仅支持 8 或 20");
    }
    const interpolate = input.interpolate ?? true;
    payload.sampler_steps = steps;
    payload.interpolate = interpolate;
    return {
      modeKind,
      payload,
      normalized: {
        prompt,
        width: normalizedWidth,
        height: normalizedHeight,
        seconds: normalizedSeconds,
        samplerSteps: steps,
        interpolate,
        assetSummary: {
          images: images.length,
          refVideos: refVideos.length,
          refAudios: refAudios.length,
          hasSourceVideo: false,
        },
      },
    };
  }

  if (preset.family === "template") {
    const w = input.width ?? preset.canvasWidth ?? 1344;
    const h = input.height ?? preset.canvasHeight ?? 768;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 256 || h < 256 || Math.max(w, h) > 1440) {
      throw new Error("模板画幅长边不能超过 1440");
    }
    normalizedWidth = w;
    normalizedHeight = h;
    payload.width = w;
    payload.height = h;
  } else if (preset.family === "recipe") {
    normalizedWidth = preset.width ?? preset.canvasWidth ?? null;
    normalizedHeight = preset.height ?? preset.canvasHeight ?? null;
  }

  return {
    modeKind,
    payload,
    normalized: {
      prompt,
      width: normalizedWidth,
      height: normalizedHeight,
      seconds: normalizedSeconds,
      samplerSteps: null,
      interpolate: null,
      assetSummary: {
        images: images.length,
        refVideos: refVideos.length,
        refAudios: refAudios.length,
        hasSourceVideo: false,
      },
    },
  };
}
