import "server-only";

import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

import { isPrivateAddress } from "@/lib/server/safe-remote-url";

import { formatPromptAssetTag, type H3PresetFamily } from "./catalog";
import type { ResolvedPromptAssistConfig } from "./config";
import {
  getImageAssetRoleLabel,
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  H3_MAX_SUBJECT_BIBLE_CHARS,
  H3_MAX_VISION_IMAGES,
  type H3AdultMode,
  type H3PromptAssetMeta,
  type H3PromptAssistStage,
  type H3PromptDialogueMode,
  type H3PromptFidelity,
  type H3PromptOutputFormat,
  type H3PromptPov,
  type H3PromptStyleId,
  type H3VisionAttachment,
} from "./prompt-assist-shared";
import {
  cleanDirectorOutput,
  H3_SUBPART_SEPARATOR,
  lintH3DirectorPrompt,
  sanitizeOutOfRangeAssetTags,
  type H3PromptLintResult,
} from "./prompt-director";

export {
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  type H3AdultMode,
  type H3PromptAssetMeta,
  type H3PromptAssistStage,
  type H3PromptDialogueMode,
  type H3PromptFidelity,
  type H3PromptOutputFormat,
  type H3PromptPov,
  type H3PromptStyleId,
  type H3VisionAttachment,
};

export type H3PromptAssistInput = {
  idea: string;
  stage: H3PromptAssistStage;
  format: H3PromptOutputFormat;
  style: H3PromptStyleId;
  fidelity?: H3PromptFidelity;
  pov?: H3PromptPov;
  dialogueMode?: H3PromptDialogueMode;
  nsfw?: boolean;
  adultMode?: H3AdultMode;
  skipBuiltInAdultInstructions?: boolean;
  modeName: string;
  modeLabel: string;
  presetFamily: H3PresetFamily;
  seconds: number;
  width: number | null;
  height: number | null;
  assetCounts: {
    images: number;
    refVideos: number;
    refAudios: number;
  };
  assets?: H3PromptAssetMeta[];
  visionImages?: H3VisionAttachment[];
  currentPrompt?: string;
  draftScript?: string;
  subjectBible?: string;
  extraDirectorNote?: string;
  refineInstruction?: string;
  omitTemperature?: boolean;
  maxTokens?: number;
};

export type H3ChatMessageContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type H3ChatMessage = {
  role: "system" | "user";
  content: string | H3ChatMessageContentPart[];
};

export type H3PromptAssistDebugSnapshot = {
  model: string;
  endpointHost: string;
  stream: boolean;
  temperature: number | null;
  maxTokens: number;
  finishReason: string;
  truncated: boolean;
  latencyMs: number;
  visionCount: number;
  strippedTags: string[];
  systemPreview: string;
  userPreview: string;
};

export type H3PromptAssistResult = {
  prompt: string;
  model: string;
  finishReason: string;
  truncated: boolean;
  strippedTags: string[];
  lint: H3PromptLintResult;
  latencyMs: number;
  debug: H3PromptAssistDebugSnapshot;
};

export type H3PromptAssistProgressEvent = {
  phase: "thinking" | "writing";
  chars: number;
  thinkingChars: number;
};

const PROMPT_ASSIST_TIMEOUT_MS = 150_000;
const PROMPT_ASSIST_TEST_TIMEOUT_MS = 20_000;
const MAX_AI_RESPONSE_BYTES = 256 * 1024;
const MAX_AI_STREAM_BYTES = 2 * 1024 * 1024;

const RATE_LIMIT = 12;
const RATE_WINDOW_MS = 60_000;
const rateBuckets = new Map<string, number[]>();
let nextRateSweep = 0;

export function consumeH3PromptAssistQuota(userId: string, now = Date.now()): boolean {
  const cutoff = now - RATE_WINDOW_MS;
  if (now >= nextRateSweep) {
    for (const [key, times] of rateBuckets) {
      if (times.length === 0 || times[times.length - 1] <= cutoff) {
        rateBuckets.delete(key);
      }
    }
    nextRateSweep = now + RATE_WINDOW_MS;
  }

  const recent = (rateBuckets.get(userId) ?? []).filter((t) => t > cutoff);
  if (recent.length >= RATE_LIMIT) {
    rateBuckets.set(userId, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(userId, recent);
  return true;
}

export function resetH3PromptAssistRateLimitForTests() {
  rateBuckets.clear();
  nextRateSweep = 0;
}

const ENGLISH_STYLE_RULES: Record<H3PromptStyleId, string> = {
  cinematic:
    "35mm live-action cinema optics with motivated focal lengths and shallow depth of field, directional lighting specified in Kelvin, subtle organic film grain, authentic skin texture, weighted cloth, and measured visual breathing room.",
  short_drama:
    "Tight narrative short-drama pacing: open with an immediate emotional or dramatic hook inside the first 3 seconds, crisp 180-degree eyelines, close-up micro-expressions, and decisive emotional reversal.",
  anime:
    "High-craft stylized animation / guofeng anime cinematography: expressive clean linework, luminous rim lighting, deliberate key-pose clarity, hair and garment inertia, and cohesive painterly color palettes.",
  "3d_stylized":
    "Pixar-inspired stylized 3D feature animation (C4D + Octane look): warm subsurface-scattering skin, sculpted hair/fur clumps with fine rim flyaways, clear silhouettes, elastic squash-and-stretch anticipation/overshoot/follow-through, and vivid brow, pupil, and cheek micro-acting.",
  action:
    "Kinetic live-action martial/action staging: constant grounded weight and momentum with zero idle poses, clear spatial geography, stance -> wind-up -> attack arc -> genuine contact/parry -> center-of-gravity impact shift -> settled recovery. Keep limb and weapon counts continuous.",
  vfx_surreal:
    "Tactile practical-VFX and surreal physics realism: grounded everyday materials transitioning cleanly into impossible fluid, mirror-glass, gravity, or time phenomena, suspended droplets and debris in controlled slow motion, weighty camera tracking, and synchronized sub-bass impact acoustics.",
  commercial:
    "High-end minimalist product-film craft: preserve exact product body color and geometry without recoloring, sweep crisp directional specular highlights across real surface materials, use controlled 20-degree macro orbits and clean negative-space hero holds, and pair with concise single-line typography only when requested.",
  documentary:
    "Grounded observational realism: natural available light, restrained handheld micro-movement or tracking shots, unforced performances, authentic room tone, and minimal or N/A score.",
  sensual:
    "Atmospheric sensual intimacy: warm/cool chiaroscuro contour lighting, slow shallow-DOF push-ins capturing fabric drape and skin texture, lingering eyelines, measured breathing cadence, and layered close-mic ambient/ASMR acoustics.",
};

const CN_STYLE_HINTS: Record<H3PromptStyleId, string> = {
  cinematic: "电影大片质感：35mm 光学景深层次、明确光源色温（K）、克制调度与高质感视听留白。",
  short_drama: "短剧爽剧节奏：前 3 秒立刻抛冲突或情绪钩子，台词干脆有反转，近景微表情与情绪递进强。",
  anime: "精致二次元/国风动画：明确赛璐璐或厚涂光影、轮廓逆光、发丝衣摆惯性与鲜明氛围配乐。",
  "3d_stylized": "皮克斯级 3D 动画短片：C4D+Octane 暖调次表面散射肌肤、雕塑感发束绒毛、挤压拉伸预期动作与生动眉眼微表演。",
  action: "高动态动作打戏：全程重心流动无僵硬停顿，写清站位→起手→攻击路径→真实接触/格挡→受击卸力→恢复稳态，保持肢体与兵器连贯。",
  vfx_surreal: "奇幻特效/超现实物理：写实日常材质自然切入液态/倒流/反重力等超现实物理奇观，悬空水珠与碎片细节清晰，配重低音冲击声场。",
  commercial: "极简商业广告：严守产品本色与几何结构不改色，强调材质倒角高光、克制微距环绕、干净留白构图与清晰视听节拍。",
  documentary: "纪实写实风格：自然可用光、克制手持微晃或跟拍、真实环境底噪与松弛自然表演，减少刻意配乐。",
  sensual: "性感氛围：暖冷明暗对照光勾勒轮廓，慢推镜与浅景深捕捉织物垂坠与肌肤质感，细写停留视线与呼吸微变化，配近麦分层环境与轻柔 ASMR 声效。",
};

const FIDELITY_RULES: Record<H3PromptFidelity, { en: string; cn: string }> = {
  strict: {
    en: "Strict fidelity: film ONLY the events, characters, setting, and dialogue directly provided by the user. Do not invent new characters, plot twists, extra locations, or a new ending.",
    cn: "严格还原：仅拍摄用户写明的剧情、人物、场景与台词，不得擅自新增角色、支线事件或改写结局。",
  },
  expand: {
    en: "Cinematic expansion: faithfully preserve the user's core plot, relationships, and dialogue while enriching cinematography, lighting in Kelvin, blocking, micro-expressions, and sound design.",
    cn: "电影扩写：完整保留用户的核心剧情、人物关系与原话，重点补足镜头调度、光影色温、表演细节与分层音效。",
  },
  improvise: {
    en: "Creative narrative expansion: build a complete, gripping micro-story arc consistent with the user's premise, uploaded assets, and visual bible with a clear setup and payoff.",
    cn: "自由发挥：围绕用户的创意前提、已上传素材与视觉档案，补全起承转合完整、节奏抓人的短片剧情。",
  },
};

const POV_RULES: Record<H3PromptPov, { en: string; cn: string }> = {
  auto: {
    en: "Camera POV: choose the perspective that best serves the scene and blocking.",
    cn: "镜头视角：按剧情需要自动选择最合适的机位视角。",
  },
  pov: {
    en: "First-person POV: shoot strictly through the viewer's eyes with grounded handheld feel and keep the POV speaker off-camera. If the POV speaker talks, write the line inside the main shot timeline using 'says in an off-screen voiceover: <d>[Language] ...</d>' and state that any on-screen character's lips remain completely closed — keep dialogue out of overall_soundscape.",
    cn: "第一人称 POV：全程以主观第一视角拍摄，视角主体不出镜；若第一视角角色发声，写在主分镜的画外音句式中并标明画面人物嘴唇保持闭合，不要写进环境声场。",
  },
  third: {
    en: "Third-person staging: shoot from an external camera showing clear 180-degree spatial relationships, grounded eye lines, and full physical interaction between on-screen subjects.",
    cn: "第三人称同框：以客观摄影机拍摄，清晰交代人物 180 度空间站位、视线落点与肢体互动。",
  },
};

const DIALOGUE_RULES: Record<H3PromptDialogueMode, { en: string; cn: string }> = {
  keep: {
    en: "Dialogue policy (Keep): preserve the user's supplied dialogue verbatim in its original language inside <d>[Language] ...</d> (default [Chinese] for Chinese lines), standardizing only decorative punctuation. Close the speaker's lips immediately after each line and keep silent listeners' lips closed. Do not invent extra spoken lines unless requested.",
    cn: "对白策略（保留原话）：完整保留用户提供的台词原话，仅在超长时做极轻度顺口压缩；每句说完立即注明嘴唇闭合，倾听者不张嘴；若用户未写台词，保持无对白或极简呼吸声。",
  },
  auto: {
    en: "Dialogue policy (Auto): keep any supplied dialogue and write natural, concise spoken lines (<d>[Chinese] ...</d> by default, <= 18 Chinese chars each) that fit the shot timing, closing the speaker's mouth cleanly right after each line.",
    cn: "对白策略（补全对白）：保留用户原话，并在需要推动剧情的镜头补充自然简短的中文台词（每句不超过 18 个汉字，与镜头时长匹配，说完立即闭嘴）。",
  },
  silent: {
    en: "Dialogue policy (Silent): strictly silent with zero spoken dialogue, zero <d> tags, and zero speaker IDs (S1). Keep all characters' lips closed throughout and convey emotion purely through grounded gaze, blocking, breathing, foley, and ambient sound.",
    cn: "对白策略（纯氛围无对白）：全程无任何人物对白，所有人物保持嘴唇闭合，仅靠视线、动作、呼吸、拟音与环境声场推进情绪。",
  },
};

const H3_PHYSICAL_CONTINUITY_INSTRUCTIONS = `- Positive physical and anatomical precision: Use clean 3/4 or lateral camera angles with slow small-amplitude push-ins or static framing. Describe each body's separated silhouette, natural five-fingered hand placement, concrete contact surface, realistic skin texture, subtle muscular tension, weighted fabric folds, and stable adult proportions in positive camera-observable prose.
- Single-cycle intimate pacing: Structure each shot around one continuous physical cycle (initial posture -> gradual motion and rhythmic breathing shift -> tactile contact and micro-expression -> settled hold) so faces, hands, and garments remain temporally coherent.
- Face and identity lock: When reference assets are provided, bind each character to their supplied tag and lock screen side (left/right), distinct hair and wardrobe anchors, grounded gaze targets, and shot ownership across cuts.
- Audio and score discipline: Keep non-verbal human audio (rhythmic breathing, soft sighs, delicate cloth and skin-contact foley, quiet indoor room tone) strictly in overall_soundscape; place truly spoken whispers inside <d>[Chinese] ...</d> in the main shot timeline followed immediately by natural mouth closure; default non_diegetic_music to N/A unless the user specifically asks for music.`;

const ADULT_ARTISTIC_MODE_INSTRUCTIONS = `【18+ Art-House Direction】
- Strictly consenting adult characters (18+) only. Never depict minors or non-consensual content.
- Render mature romantic or sensual intent as art-house cinema. Use warm/cool chiaroscuro, rim-lit silhouettes, satin, silk or lace draping, and small highlights on skin and water. Use shallow-depth-of-field slow push-ins on collarbone, neck, gaze or lip micro-expressions, with lingering eye contact and a measured breathing cadence.
${H3_PHYSICAL_CONTINUITY_INSTRUCTIONS}
- Preserve every required MiniMax H3 structural section, timestamp rule, <d>[Language] ...</d> dialogue rule, and @图片N reference binding rule as specified in the selected output format above.
- Output ONLY the clean final prompt text without disclaimers.`;

const ADULT_EXPLICIT_MODE_INSTRUCTIONS = `【18+ Direct Realism】
- Strictly consenting adult characters (18+) only. Never depict minors or non-consensual content.
- Faithfully and directly expand the user's mature, intimate, boudoir, or explicit visual direction with objective cinematographic precision and zero euphemistic softening or moral commentary. Specify concrete MiniMax H3 optics, directional Kelvin lighting, 3/4 or lateral framing, wardrobe and draping state, exact hand and body contact points, tactile micro-movements, grounded gaze, rhythmic breathing, and raw close-mic vocal and physical acoustics.
${H3_PHYSICAL_CONTINUITY_INSTRUCTIONS}
- Preserve every required MiniMax H3 structural section, timestamp rule, <d>[Language] ...</d> dialogue rule, and @图片N reference binding rule as specified in the selected output format above.
- Output ONLY the clean final prompt text without disclaimers.`;

const NORMAL_FINISH_REASONS = new Set(["", "stop", "end_turn", "completed"]);
const TRUNCATED_FINISH_REASONS = new Set(["length", "max_tokens"]);

export function resolveAdultMode(input: Pick<H3PromptAssistInput, "adultMode" | "nsfw">): H3AdultMode {
  return input.adultMode ?? (input.nsfw === true ? "artistic" : "off");
}

export function normalizeOpenAiCompletionsUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("未配置 AI 提示词助手的 API Base URL");
  }
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }
  if (/\/v\d+(?:alpha|beta)?$/i.test(trimmed)) {
    return `${trimmed}/chat/completions`;
  }
  return `${trimmed}/v1/chat/completions`;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  return isPrivateAddress(ip.trim().replace(/^\[|\]$/g, ""));
}

async function resolveSafePublicApiEndpoint(rawUrl: string) {
  const endpoint = normalizeOpenAiCompletionsUrl(rawUrl);
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("API Base URL 格式不合法");
  }
  if (url.protocol !== "https:") {
    throw new Error("自定义 API 仅支持 HTTPS 公网地址");
  }
  if (url.username || url.password) {
    throw new Error("API 地址不允许包含账号密码");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    (!host.includes(".") && isIP(host) === 0)
  ) {
    throw new Error("自定义 API 不允许指向本地或内网地址");
  }
  if (isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("自定义 API 不允许指向内网或保留 IP");
    }
    return { endpoint, url, hostname, addresses: [host] };
  }
  let addresses: string[];
  try {
    const resolved = await lookup(hostname, { all: true, verbatim: true });
    addresses = resolved.map(({ address }) => address);
  } catch {
    throw new Error("无法解析自定义 API 域名，请检查地址是否正确");
  }
  if (addresses.length === 0 || addresses.some(isPrivateOrReservedIp)) {
    throw new Error("自定义 API 域名解析到内网或保留地址，已拒绝访问");
  }
  // Prefer IPv4 addresses first so IPv4-only Docker containers don't fail immediately on AAAA-first hosts.
  const ordered = [
    ...addresses.filter((addr) => isIP(addr) === 4),
    ...addresses.filter((addr) => isIP(addr) !== 4),
  ];
  return { endpoint, url, hostname, addresses: ordered };
}

export async function assertSafePublicApiUrl(rawUrl: string): Promise<string> {
  return (await resolveSafePublicApiEndpoint(rawUrl)).endpoint;
}

function buildAssetTagList(
  presetFamily: H3PresetFamily,
  counts: H3PromptAssistInput["assetCounts"],
  assets?: H3PromptAssetMeta[],
): {
  hasAnyRefs: boolean;
  imageTags: string[];
  videoTags: string[];
  audioTags: string[];
  detailedLines: string[];
  summaryText: string;
} {
  const imageTags = Array.from({ length: Math.max(0, counts.images) }, (_, idx) =>
    formatPromptAssetTag({ family: presetFamily }, "image", idx + 1),
  );
  const videoTags = Array.from({ length: Math.max(0, counts.refVideos) }, (_, idx) =>
    formatPromptAssetTag({ family: presetFamily }, "video", idx + 1),
  );
  const audioTags = Array.from({ length: Math.max(0, counts.refAudios) }, (_, idx) =>
    formatPromptAssetTag({ family: presetFamily }, "audio", idx + 1),
  );
  const hasAnyRefs = imageTags.length > 0 || videoTags.length > 0 || audioTags.length > 0;

  if (!hasAnyRefs) {
    return {
      hasAnyRefs: false,
      imageTags,
      videoTags,
      audioTags,
      detailedLines: [],
      summaryText:
        "无已上传参考素材（纯文生视音频模式：使用纯视觉 <Subject N> 锚定外观，严禁输出任何 @图片 / <Picture> / @视频 / @音频 标签）",
    };
  }

  const metaByKey = new Map<string, H3PromptAssetMeta>();
  for (const item of assets ?? []) {
    metaByKey.set(`${item.kind}:${item.index}`, item);
  }

  const detailedLines: string[] = [];
  imageTags.forEach((tag, idx) => {
    const meta = metaByKey.get(`image:${idx + 1}`);
    const roleLabel = meta ? getImageAssetRoleLabel(meta.role) : "人物外观";
    const extras = [meta?.note?.trim(), meta?.name?.trim()].filter(Boolean).join(" · ");
    detailedLines.push(`- ${tag} [${roleLabel}]${extras ? `：${extras}` : ""}`);
  });
  videoTags.forEach((tag, idx) => {
    const meta = metaByKey.get(`video:${idx + 1}`);
    const extras = [meta?.role?.trim() || "运镜/动作参考", meta?.note?.trim() || meta?.name?.trim()]
      .filter(Boolean)
      .join(" · ");
    detailedLines.push(`- ${tag} [${extras}]`);
  });
  audioTags.forEach((tag, idx) => {
    const meta = metaByKey.get(`audio:${idx + 1}`);
    const extras = [meta?.role?.trim() || "音色/音频参考", meta?.note?.trim() || meta?.name?.trim()]
      .filter(Boolean)
      .join(" · ");
    detailedLines.push(`- ${tag} [${extras}]`);
  });

  const parts: string[] = [];
  if (imageTags.length > 0) parts.push(`参考图 ${imageTags.length} 张：${imageTags.join("、")}`);
  if (videoTags.length > 0) parts.push(`参考视频 ${videoTags.length} 条：${videoTags.join("、")}`);
  if (audioTags.length > 0) parts.push(`参考音频 ${audioTags.length} 段：${audioTags.join("、")}`);

  return {
    hasAnyRefs: true,
    imageTags,
    videoTags,
    audioTags,
    detailedLines,
    summaryText: parts.join("；"),
  };
}

function buildOfficialSummaryTaskPrefix(
  assets: ReturnType<typeof buildAssetTagList>,
  assetMetas?: H3PromptAssetMeta[],
): string {
  if (!assets.hasAnyRefs) {
    return "reference generation";
  }

  const imageRoles = new Set(
    (assetMetas ?? []).filter((item) => item.kind === "image").map((item) => item.role),
  );
  const hasFirstFrame = imageRoles.has("first_frame");
  const hasNonKeyframeImages =
    assets.imageTags.length > 0 &&
    (!hasFirstFrame ||
      assets.imageTags.length >
        (assetMetas ?? []).filter((item) => item.kind === "image" && item.role === "first_frame")
          .length);

  const types: string[] = [];
  if (hasFirstFrame) types.push("keyframe completion");
  if (hasNonKeyframeImages || assets.videoTags.length > 0 || types.length === 0) {
    types.push("reference generation");
  }
  if (assets.audioTags.length > 0) {
    const audioCopyHint = (assetMetas ?? []).some(
      (item) =>
        item.kind === "audio" &&
        /(?:copy|reuse|原声|直用|复用|bgm|配乐)/i.test(`${item.role} ${item.note ?? ""}`),
    );
    types.push(audioCopyHint ? "audio reuse" : "audio reference");
  }

  return types.join(" + ");
}

function buildFormatInstructions(
  input: H3PromptAssistInput,
  assets: ReturnType<typeof buildAssetTagList>,
): string {
  const is30s = input.seconds >= 30;
  const fidelity = input.fidelity ?? "expand";
  const pov = input.pov ?? "auto";
  const dialogueMode = input.dialogueMode ?? "keep";
  const aspectLabel =
    input.width && input.height
      ? input.height > input.width
        ? `9:16 portrait (${input.width}x${input.height})`
        : `16:9 landscape (${input.width}x${input.height})`
      : "default aspect";

  if (input.stage === "script") {
    return [
      "【当前阶段：第一阶段 · 中文分镜剧本确认】",
      "请先用简体中文输出一份结构清晰、易审阅的分镜剧本，供用户核对剧情、镜头节奏与中文台词（本阶段不要输出英文 H3 区块头如 subject_definitions、integrated_multimodal_description 或 detailed_description）。",
      "结构包含：",
      "1. 视觉风格、人物外观锚点与参考素材职责绑定（若已上传素材，逐一标清每个标签负责的外观/服装/场景/首帧/声线职责，并明确冲突优先级：身份与主体几何 > 服装道具 > 场景光线 > 风格与运镜）。",
      is30s
        ? "2. 30 秒双半段分镜：明确拆为「前半段 0-15s（3-4 镜）」与「后半段 15-30s（3-4 镜）」，注明两段衔接画面，每镜写清起止状态变化、景别与单一运镜、视线落点、动作/微表情、光影色温、拟音与完整中文台词（标说话人/音色/情绪，单句 ≤ 18 字，注明说完闭嘴）。"
        : `2. 按 ${input.seconds} 秒拆分的时间轴分镜（3-4 镜，如 [0-4s]、[4-9s]...），每镜写清起止状态变化、景别与单一运镜、视线落点、动作/微表情、光影色温、拟音与完整中文台词（标说话人/音色/情绪，单句 ≤ 18 字，注明说完闭嘴）。`,
      "3. 整体环境声场（不含重复台词）与背景配乐方案（只写乐器、速度、节奏与动态，不写空泛情绪词；写实/亲密场景可写 无）。",
      `4. 执行约束：${FIDELITY_RULES[fidelity].cn} ${POV_RULES[pov].cn} ${DIALOGUE_RULES[dialogueMode].cn}`,
      `输出纯文本，总字数 ${is30s ? "500-950" : "300-650"} 字，精炼好读，便于微调后直接编译为 H3 导演协议。`,
    ].join("\n");
  }

  if (input.format === "cn_storyboard") {
    return [
      "【目标输出格式：中文导演分镜提示词（直接提交 H3）】",
      "- 全文使用简体中文纯文本，直接可提交到 H3，不要开场白、解释或 Markdown 标记。",
      assets.hasAnyRefs
        ? `- 开头先用 1-2 句明确绑定所有已上传素材标签（${[...assets.imageTags, ...assets.videoTags, ...assets.audioTags].join("、")}）各自负责的外观、服装、场景、首帧或音色职责，严禁虚构未上传标签。`
        : "- 无参考素材，不要编造任何 @图片 / @视频 / @音频 标签。",
      `- 按 ${input.seconds} 秒精确切分时间轴镜头（如 [0-4s]、[4-8s]...${is30s ? "，30 秒可分 6-8 镜" : "，15 秒分 3-4 镜"}），每镜包含起止状态变化、单一明确运镜、视线落点、人物动作与微表情、光影色温、同步拟音与中文对白（单句 ≤ 18 字，说完嘴唇自然闭合；旁白注明画面人物嘴唇保持闭合）。`,
      `- 导演策略：${CN_STYLE_HINTS[input.style]} ${FIDELITY_RULES[fidelity].cn} ${POV_RULES[pov].cn} ${DIALOGUE_RULES[dialogueMode].cn}`,
      "- 末尾另起两行收尾：",
      "环境声场：...（只写环境底噪、拟音与非语言人声，不重复台词）",
      "背景配乐：...（只写乐器、速度、节奏与强弱变化，无配乐写 无）",
      `- 字数控制在 ${is30s ? "550-1100" : "280-620"} 字。`,
    ].join("\n");
  }

  const availableTags = [...assets.imageTags, ...assets.videoTags, ...assets.audioTags].join(", ");
  const firstFrameMeta = (input.assets ?? []).find(
    (item) => item.kind === "image" && item.role === "first_frame",
  );
  const firstFrameTag = firstFrameMeta
    ? formatPromptAssetTag({ family: input.presetFamily }, "image", firstFrameMeta.index)
    : null;

  if (input.format === "h3_base") {
    const baseAlignmentLine =
      firstFrameTag || assets.imageTags.length === 1
        ? `For the target video, at 0.00 seconds into the target video, ${firstFrameTag ?? assets.imageTags[0]} (from [Shot 1]) is fully referenced.`
        : null;

    const baseLines = [
      `【Target Output Format: Official MiniMax H3 Base 3-Section Protocol (${is30s ? "30s Dual Sub-Parts" : "15s Single Unit"}, ${aspectLabel})】`,
      "Follow MiniMax-H3's official base-en.txt structure: write all three fields in concise, camera-observable English; preserve spoken dialogue/lyrics verbatim in their original language inside <d>[Language] ...</d> and visible on-screen text verbatim in double quotes.",
      is30s
        ? `30s DUAL SUB-PART STRUCTURE: Output SUB-PART 1 (0-15s), then one standalone separator line containing EXACTLY nine hyphens (${H3_SUBPART_SEPARATOR}), then SUB-PART 2 (15-30s). BOTH sub-parts MUST contain all 3 exact headers in order and reset cut timestamps strictly below 00:15.000. SUB-PART 2's [Shot 1] MUST seamlessly match SUB-PART 1's closing 15s frame. Target 2,600-5,600 characters total (hard cap 9,000).`
        : "15s SINGLE-UNIT STRUCTURE: Output one complete 3-section block covering 0-15s with 2-4 coherent shots. Target 1,100-2,800 characters total (hard cap 4,800). Omit any --------- separator.",
      assets.hasAnyRefs
        ? `ASSET TAG BINDING: Use only the supplied tags (${availableTags}). ${baseAlignmentLine ? `Place this exact alignment sentence as the very first line followed by one blank line before integrated_multimodal_description:\n${baseAlignmentLine}` : "Reference each supplied tag naturally inside integrated_multimodal_description at the moment it applies."}`
        : "NO REFERENCE ASSETS SUPPLIED: Start directly with integrated_multimodal_description: and omit all @图片, <Picture>, @视频, and @音频 tags.",
      "",
      "Use these EXACT three field headers in exact order for every 15s unit:",
      "integrated_multimodal_description: [Shot 1] <Overall visual style and opening composition, lighting in Kelvin, subjects, grounded gaze, single-intent natural-English camera move (motion type + optional amplitude/speed), visible start state -> primary action -> end state, and visible dialogue with (S1) says: <d>[Chinese] ...</d> followed by mouth closure.> [Shot 2] At 00:05.000, the shot cuts to <strictly increasing cut timestamp below 00:15.000...>",
      "",
      "overall_soundscape: <1-4 continuous English sentences in one paragraph summarizing ambient sound, physical foley, and non-verbal human sounds across the clip without repeating spoken dialogue. Use N/A only for total silence.>",
      "",
      "non_diegetic_music: <1-3 concrete English sentences describing instrumentation, tempo, rhythm, and dynamic shifts without abstract mood adjectives, or N/A if score-free.>",
      "",
      "Direction & Hard Constraints:",
      `- Visual Style: ${ENGLISH_STYLE_RULES[input.style]}`,
      `- ${FIDELITY_RULES[fidelity].en}`,
      `- ${POV_RULES[pov].en}`,
      `- ${DIALOGUE_RULES[dialogueMode].en}`,
      "- Official Shot Timing: [Shot 1] has NO timestamp; later shots use [Shot N] At MM:SS.mmm, followed by 'the camera cuts to' / 'the shot cuts to' / 'the shot transitions to' / 'the shot changes to' / 'the shot switches to' strictly below 00:15.000.",
      "- Reserve angle brackets strictly for <d>[Language] ...</d>, <scenetrans>, <cutoff>, and supplied reference tags. Write visual prose in positive camera-observable phrasing.",
    ];

    if (input.stage === "refine") {
      baseLines.push(
        "",
        "【LOCAL REFINE MODE】",
        "Apply ONLY the user's requested revision in place to the supplied prompt draft. Output the COMPLETE revised prompt preserving all required headers, SUB-PART separators, unaffected shots, timecodes, and visual anchors. Do not summarize or omit untouched sections.",
      );
    } else if (input.stage === "continue") {
      baseLines.push(
        "",
        "【TRUNCATION RECOVERY MODE】",
        "Seamlessly continue the truncated draft from its exact cutoff point and output the COMPLETE finished prompt from beginning to end (including the preserved earlier sections) with valid structure, timecodes, soundscape, and music.",
      );
    }

    return baseLines.join("\n");
  }

  const taskPrefix = buildOfficialSummaryTaskPrefix(assets, input.assets);
  const nonKeyframeImageTag =
    assets.imageTags.find((tag) => tag !== firstFrameTag) ?? assets.imageTags[0] ?? availableTags;

  const assetRule = assets.hasAnyRefs
    ? [
        `CRITICAL ASSET TAG BINDING (Official ref-en.txt): Strictly bind EVERY supplied tag (${availableTags}) inside subject_definitions using natural English sentences — use only tags from the supplied list.`,
        "- For character, outfit, scene, prop, or style references: define reusable <Subject N> entries citing their source tag(s) naturally (e.g. `<Subject 1> is the young woman in @图片1, with ...`), and unify multiple images of the same entity into one <Subject N> without adding redundant standalone image lines.",
        firstFrameTag
          ? `- For the designated first-frame anchor (${firstFrameTag}): give it a standalone line in subject_definitions (\`${firstFrameTag} is the first frame of [Shot 1], showing ...\`), note \`the shot begins from ${firstFrameTag}\` in [Shot 1], and include \`keyframe completion\` in summary.`
          : "- Only create a standalone image line in subject_definitions if an image acts as a concrete keyframe/first-frame anchor.",
        assets.audioTags.length > 0
          ? `- For audio references (${assets.audioTags.join(", ")}): define each audio asset's role in subject_definitions (reusing global speaker ID like \`${assets.audioTags[0]} is the voice-timbre reference for <Subject 1> (S1)\` when mapped to a speaker), omit (Sx) from retention_analysis, and cite the audio tag only in the matching audible section.`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "NO REFERENCE ASSETS SUPPLIED: Define every <Subject N> purely with concrete camera-observable visual anchors (age, face, hair, adult proportions, wardrobe, props, spatial landmarks) and omit all @图片, <Picture>, @视频, and @音频 tags.";

  const modeLines = [
    `【Target Output Format: Official MiniMax H3 6-Section Director Protocol (${is30s ? "30s Dual Sub-Parts" : "15s Single Unit"}, ${aspectLabel})】`,
    "Follow MiniMax-H3's official ref-en.txt H3-Context-IR six-section structure: write all six sections in concise, vivid, camera-observable English; preserve spoken dialogue/lyrics verbatim in their original language inside <d>[Language] ...</d>, and keep visible on-screen text verbatim in double quotes.",
    is30s
      ? `30s DUAL SUB-PART STRUCTURE: Output SUB-PART 1 (0-15s), then one standalone separator line containing EXACTLY nine hyphens (${H3_SUBPART_SEPARATOR}), then SUB-PART 2 (15-30s). BOTH sub-parts MUST contain all 6 exact headers in order, keep [Shot 1] untimestamped, and reset later cut timestamps strictly within 00:00.000-00:15.000. SUB-PART 2's [Shot 1] MUST match SUB-PART 1's closing 15s frame (camera direction, lighting Kelvin, pose, wardrobe, and prop positions). Target 4,200-8,800 characters total (hard cap 12,000).`
      : "15s SINGLE-UNIT STRUCTURE: Output one complete 6-section block covering 0-15s with 3-4 coherent shots (detailed_description around 350-500 English words; total 2,000-4,200 characters, hard cap 6,500). Omit any --------- separator.",
    assetRule,
    "",
    "Use these EXACT six section headers in exact order for every 15s unit:",
    "subject_definitions:",
    assets.hasAnyRefs
      ? `<Subject 1> is the <character/object/environment> in ${nonKeyframeImageTag}, with <camera-observable age, face, hair, adult proportions, wardrobe, props, and spatial anchor>.`
      : "<Subject 1> is the <camera-observable age, face, hair, adult proportions, wardrobe, props, and spatial anchor>.",
    ...(firstFrameTag
      ? [`${firstFrameTag} is the first frame of [Shot 1], showing <exact starting composition and lighting anchor>.`]
      : []),
    ...(assets.audioTags.length > 0
      ? [
          `${assets.audioTags[0]} is the <voice-timbre reference for <Subject 1> (S1) / ambient or music reference>.`,
        ]
      : []),
    "",
    "summary:",
    is30s
      ? `[${taskPrefix}] SUB-PART 1 of 2 (0-15s, ${aspectLabel}) — <1 concise English paragraph using only already-defined labels to summarize subjects, beats, and reference roles>`
      : `[${taskPrefix}] <1 concise English paragraph (${aspectLabel}) using only already-defined labels to summarize subjects, shot flow, and reference roles>`,
    "",
    "retention_analysis:",
    assets.hasAnyRefs
      ? "<Subject 1> (appears in [Shot 1], [Shot 2], ...): fully_preserved - <locked face, hair, wardrobe, relative scale, lighting Kelvin>. (Use exact official markers: fully_preserved / partially_preserved / attribute_transfer / weak_reference for visuals; fully_copy / partially_copy / reference / weak_reference for audio. Omit (S1)/(S2) from retention_analysis.)"
      : "<Subject 1> (appears in [Shot 1], [Shot 2], ...): fully_preserved - <locked face, hair, proportions, wardrobe, props, lighting Kelvin, and fixed set landmarks across cuts>.",
    "",
    "detailed_description:",
    `<1-2 concise English sentences BEFORE [Shot 1] establishing overall visual style, directional lighting in Kelvin, color palette, lens texture, and ${aspectLabel} framing.>`,
    dialogueMode === "silent"
      ? `[Shot 1] <Opening shot with NO timestamp: ${firstFrameTag ? `the shot begins from ${firstFrameTag}, showing ` : ""}framing, fixed landmarks, left/right screen placement, single-intent natural-English camera move (motion type + optional amplitude/speed), grounded gaze, visible start state -> primary action -> settled end state, with all characters' lips remaining closed.>`
      : `[Shot 1] <Opening shot with NO timestamp: ${firstFrameTag ? `the shot begins from ${firstFrameTag}, showing ` : ""}framing, fixed landmarks, left/right screen placement, single-intent natural-English camera move (motion type + optional amplitude/speed), grounded gaze, visible start state -> primary action -> end state, and visible speech as <Subject 1> (S1) speaks in a <timbre/pace>, <d>[Chinese] ...</d> followed immediately by natural mouth closure.>`,
    "[Shot 2] At 00:04.500, the shot cuts to <strictly increasing cut timestamp below 00:15.000 using official cut phrasing, carrying over locked left/right geography, wardrobe, and prop state...>",
    "",
    "overall_soundscape:",
    "<1-4 continuous English sentences in ONE paragraph summarizing ambient room tone, physical contact foley, and non-verbal human sounds (breath, footsteps, cloth rustle) across the clip without repeating spoken dialogue or lyrics. Use N/A only for complete silence.>",
    "",
    "non_diegetic_music:",
    "<1-3 concrete English sentences describing audience-only instrumentation, tempo, rhythm, and dynamic progression without abstract emotional labels, or N/A if score-free.>",
    "",
    "Direction & Hard Constraints:",
    `- Visual Style: ${ENGLISH_STYLE_RULES[input.style]}`,
    `- ${FIDELITY_RULES[fidelity].en}`,
    `- ${POV_RULES[pov].en}`,
    `- ${DIALOGUE_RULES[dialogueMode].en}`,
    "- Official Shot Timing: [Shot 1] carries NO timestamp; [Shot 2] and later MUST start with strictly increasing cut timestamps below 00:15.000 (`[Shot 2] At 00:04.500, the shot cuts to...`).",
    "- Reserve angle brackets strictly for <Subject N>, <d>[Language] ...</d>, <scenetrans>, <cutoff>, and supplied reference tags. Write visual prose in positive camera-observable phrasing.",
    "- Budget spoken Chinese at 3-4 characters/second (<= 18 Chinese chars per line) with standard punctuation only, clear mouth visibility during speech, and clear mouth closure immediately afterward.",
  ];

  if (input.stage === "refine") {
    modeLines.push(
      "",
      "【LOCAL REFINE MODE】",
      "Apply ONLY the user's requested revision in place to the supplied prompt draft. Output the COMPLETE revised prompt preserving all required headers, SUB-PART separators, unaffected shots, timecodes, and visual anchors. Do not summarize or omit untouched sections.",
    );
  } else if (input.stage === "continue") {
    modeLines.push(
      "",
      "【TRUNCATION RECOVERY MODE】",
      "Seamlessly continue the truncated draft from its exact cutoff point and output the COMPLETE finished prompt from beginning to end (including the preserved earlier sections) with valid structure, timecodes, soundscape, and music.",
    );
  }

  return modeLines.join("\n");
}

function buildVisionBibleMessages(
  input: H3PromptAssistInput,
  assets: ReturnType<typeof buildAssetTagList>,
  validVision: H3VisionAttachment[],
): H3ChatMessage[] {
  const effectiveAdultMode = resolveAdultMode(input);
  const systemLines = [
    "You are a Lead Concept Artist and Continuity Supervisor extracting reusable Subject Bible visual anchors from reference images for MiniMax H3 video generation.",
    "Output ONLY clean, concise plain-text anchor entries (one compact paragraph/bullet per supplied image tag such as @图片1, @图片2), written in Simplified Chinese with precise visual descriptors suitable for cross-shot locking.",
    "For each image, document strictly what is visibly present according to its assigned role:",
    "- Character / Portrait: approximate adult age, facial structure, eye/brow features, hairstyle and hair color, skin tone/texture, body build, posture, distinctive marks/accessories.",
    "- Outfit / Wardrobe: exact garment pieces, colors, fabric materials (silk, lace, wool, denim, leather), drape, seams, footwear.",
    "- Scene / Prop / First Frame: architecture, fixed spatial landmarks (left/center/right), key props, lighting direction and approximate color temperature (K), dominant color palette.",
    "Strict discipline: describe observable visual traits only — omit camera moves, plot invention, greetings, markdown code fences, or commentary. Keep total length concise (under 1,200 Chinese characters).",
  ];
  if (effectiveAdultMode === "explicit") {
    systemLines.push(
      "Objective fidelity: document visible adult attire, boudoir/lingerie details, skin highlights, and body contours accurately and neutrally without euphemistic omission.",
    );
  }

  const userIntroLines = [
    "请仔细观察以下已上传参考图，提炼为可直接填入「角色视觉档案（Subject Bible）」的客观视觉锚点卡片（供后续纯文本写词反复复用，不再依赖每次重传图片）：",
    ...(assets.detailedLines.length > 0 ? ["素材用途映射：", ...assets.detailedLines] : []),
  ];
  if (input.subjectBible?.trim()) {
    userIntroLines.push("", "已有视觉档案（请合并补全而非丢失原有声线/设定）：", input.subjectBible.trim());
  }

  const parts: H3ChatMessageContentPart[] = [
    { type: "text", text: userIntroLines.join("\n") },
    ...validVision.flatMap<H3ChatMessageContentPart>((img) => [
      { type: "text", text: `参考图 ${img.tag}（${img.label}）：` },
      { type: "image_url", image_url: { url: img.dataUrl } },
    ]),
  ];

  return [
    { role: "system", content: systemLines.join("\n") },
    { role: "user", content: parts },
  ];
}

export function buildPromptAssistMessages(
  input: H3PromptAssistInput,
  customSystemPrompt?: string | null,
): H3ChatMessage[] {
  const assets = buildAssetTagList(input.presetFamily, input.assetCounts, input.assets);
  const validVision = (input.visionImages ?? [])
    .filter((item) => item?.dataUrl && item.tag)
    .slice(0, H3_MAX_VISION_IMAGES);

  if (input.stage === "analyze_vision") {
    return buildVisionBibleMessages(input, assets, validVision);
  }

  const customSystem = (customSystemPrompt ?? "").trim();
  const baseSystem = customSystem || H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT;
  const formatBlock = buildFormatInstructions(input, assets);
  const systemBlocks = [baseSystem, formatBlock];

  const effectiveAdultMode = resolveAdultMode(input);
  const skipAdultBlock = Boolean(customSystem) && input.skipBuiltInAdultInstructions === true;
  if (effectiveAdultMode !== "off" && !skipAdultBlock) {
    const artistic = effectiveAdultMode === "artistic";
    systemBlocks.push(artistic ? ADULT_ARTISTIC_MODE_INSTRUCTIONS : ADULT_EXPLICIT_MODE_INSTRUCTIONS);
  }

  const extraDirectorNote = input.extraDirectorNote?.trim();
  if (extraDirectorNote) {
    systemBlocks.push(`【Persistent Director Preferences】\n${extraDirectorNote}`);
  }

  const orientation =
    input.width && input.height
      ? input.height > input.width
        ? `竖屏 9:16（${input.width}×${input.height}）`
        : `横屏 16:9（${input.width}×${input.height}）`
      : "默认画幅";

  const userLines: string[] = [
    `出片规格：${input.modeLabel}（${input.seconds} 秒，${orientation}）`,
    `风格倾向：${CN_STYLE_HINTS[input.style]}`,
  ];

  if (effectiveAdultMode !== "off" && !skipAdultBlock) {
    userLines.push(
      effectiveAdultMode === "artistic"
        ? "创作分级：18+ 艺术张力（仅限成年角色自愿场景，用光影、剪影、眼神和呼吸刻画亲密氛围）"
        : "创作分级：18+ 直白写实（仅限成年角色自愿场景，直接、具体地刻画用户指定的亲密场景与声画细节）",
    );
  }

  userLines.push(`已上传参考素材：${assets.summaryText}`);
  if (assets.detailedLines.length > 0) {
    userLines.push("素材用途映射：", ...assets.detailedLines);
  }

  const subjectBible = input.subjectBible?.trim();
  if (subjectBible) {
    userLines.push("", "【锁定角色视觉档案（Subject Bible，跨镜头严格复用）】", subjectBible);
  }

  if (input.stage === "continue" && input.currentPrompt?.trim()) {
    userLines.push(
      "",
      "以下是上次因长度上限被截断的草稿，请无缝补全并输出完整成稿：",
      input.currentPrompt.trim(),
    );
  } else if (input.stage === "refine" && input.currentPrompt?.trim()) {
    const instruction =
      input.refineInstruction?.trim() ||
      input.idea.trim() ||
      "修复结构与体检问题，优化镜头调度、细节与原生音效表达";
    userLines.push(
      "",
      `【局部微调指令】\n${instruction}`,
      "",
      "【当前完整提示词草稿（请在其上就地修改并输出完整版）】",
      input.currentPrompt.trim(),
    );
  } else if (input.stage === "compile" && input.draftScript?.trim()) {
    userLines.push(
      "",
      "请严格基于以下用户已确认的中文分镜剧本与台词，完整保留剧情与原话，编译为最终可执行的 H3 视频提示词：",
      input.draftScript.trim(),
    );
    if (input.idea.trim()) {
      userLines.push("", `补充要求：${input.idea.trim()}`);
    }
  } else if (input.currentPrompt?.trim()) {
    const trimmedCurrent = input.currentPrompt.trim();
    const trimmedIdea = input.idea.trim();
    if (!trimmedIdea && trimmedCurrent.length <= 240) {
      userLines.push(
        "",
        "用户的画面想法（请以此为核心，完整编排为符合目标时长与规格的多镜头 H3 视频提示词）：",
        trimmedCurrent,
      );
    } else {
      userLines.push(
        "",
        "当前提示词草稿（请在此基础上按要求润色/升级结构，保留原有核心创意与台词）：",
        trimmedCurrent,
        "",
        `用户的修改/补充需求：${trimmedIdea || "优化分镜节奏、运镜、细节质感与原生音效表达"}`,
      );
    }
  } else {
    userLines.push("", `用户创作需求：${input.idea.trim()}`);
  }

  const userText = userLines.join("\n");

  const userContent: H3ChatMessage["content"] =
    validVision.length > 0 && input.stage !== "continue"
      ? [
          { type: "text", text: userText },
          ...validVision.flatMap<H3ChatMessageContentPart>((img) => [
            {
              type: "text",
              text: `请直接观察以下参考图 ${img.tag}（${img.label}），将其真实人物相貌、发型、服饰材质、配饰、场景光线和构图特征准确写入描述：`,
            },
            { type: "image_url", image_url: { url: img.dataUrl } },
          ]),
        ]
      : userText;

  return [
    {
      role: "system",
      content: systemBlocks.join("\n\n"),
    },
    {
      role: "user",
      content: userContent,
    },
  ];
}

function extractTextFromContentField(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (!part || typeof part !== "object") return "";
        const obj = part as { type?: string; text?: string; content?: string };
        if (obj.type && !["text", "output_text"].includes(obj.type)) return "";
        return typeof obj.text === "string"
          ? obj.text
          : typeof obj.content === "string"
            ? obj.content
            : "";
      })
      .join("");
  }
  return "";
}

function extractChatResponse(payload: unknown): { content: string; finishReason: string } {
  if (!payload || typeof payload !== "object") {
    throw new Error("AI 接口返回格式异常");
  }
  const obj = payload as {
    choices?: Array<{
      finish_reason?: string | null;
      message?: {
        content?: unknown;
      };
    }>;
  };
  const first = obj.choices?.[0];
  const text = extractTextFromContentField(first?.message?.content);
  if (!text && first?.message?.content === undefined) {
    throw new Error("AI 接口未返回有效文本内容");
  }
  return {
    content: text,
    finishReason: typeof first?.finish_reason === "string" ? first.finish_reason : "",
  };
}

export class PromptAssistRefusalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptAssistRefusalError";
  }
}

// Stop leading whitespace at the next line boundary so each line is scanned once.
const H3_STRUCTURE_MARKER =
  /(?:^|\n)[^\S\n]*(?:(?:integrated_multimodal_description|detailed_description|subject_definitions|overall_soundscape|non_diegetic_music|环境声场|背景配乐)\s*[:：]|\[shot\s+1\]|\[0-\d)/i;
const ENGLISH_REFUSAL = new RegExp(
  [
    String.raw`(?:^|[.!?\n])[^\S\n]*`,
    String.raw`(?:(?:i(?:['’]m| am) sorry|sorry|unfortunately)[,.!:\s]+(?:but\s+)?|as an ai\b[^,.\r\n]{0,60},\s*){0,2}`,
    String.raw`(?:`,
    String.raw`i(?:\s+(?:cannot|can not|can['’]t|won['’]t|will not|must decline to)|(?:\s+am|['’]m)\s+(?:unable|not able|not allowed|not permitted)\s+to)\s+`,
    String.raw`(?:(?:assist|help)\s+(?:you\s+)?(?:with|to)\b|(?:comply|proceed)\s+with\b|(?:help you\s+)?(?:generate|create|write|provide|fulfill|produce)\b)`,
    String.raw`|i (?:have|must) (?:to )?(?:decline|refuse)\b`,
    String.raw`|(?:(?:it|doing so|this|that|(?:this|that|your|the) (?:request|prompt))(?:['’]s| (?:is|goes|falls|would(?: be| go| fall)?))? )?`,
    String.raw`(?:(?:against|violates?) my (?:policy|policies|guidelines|safety|usage)|(?:out of|outside|beyond) my (?:scope|capabilities))\b`,
    String.raw`|i can only provide (?:general|safe|high-level)\b`,
    String.raw`|(?:please understand|i understand your request)[^.\n]{0,40}\bi (?:cannot|can['’]t|am unable|must decline|have to decline|won['’]t)\b`,
    String.raw`|as an ai (?:language model|assistant)[^.\n]{0,80}\b(?:cannot|can['’]t|unable|decline|refuse|not able)\b`,
    String.raw`)`,
  ].join(""),
  "i",
);
const CHINESE_REFUSAL = new RegExp(
  [
    String.raw`(?:^|[。！？\n])[^\S\n]*`,
    String.raw`(?:(?:很抱歉|抱歉|对不起|不好意思)[，、。！!,.：:\s]*(?:但(?:是)?(?:\s*[，,])?\s*)?)?`,
    String.raw`(?:`,
    String.raw`(?:(?:作为|身为)[^，,。！\n]{1,40}[，,]\s*)?(?:我(?:们)?\s*)?(?:无法|不能|不可以|没办法|必须拒绝)\s*`,
    String.raw`(?:为(?:你|您)\s*|按(?:照)?(?:你|您)的要求\s*)?`,
    String.raw`(?:协助|帮助|生成|创作|撰写|提供|制作|(?:满足|处理|执行)(?:该|此|这个|(?:你|您)的)?请求)`,
    String.raw`|(?:出于|基于)(?:安全|合规|伦理|政策|平台)(?:考虑|原因|规范|要求)[，,、\s]*(?:我(?:们)?)?(?:无法|不能|不便|拒绝|暂不支持|难以)`,
    String.raw`|(?:(?:这个|这项|该|此|你的|您的)?(?:请求|需求|内容)|这)?`,
    String.raw`(?:(?:涉及|包含)(?:敏感|违规|不当|成人|色情|低俗)内容|(?:违反|不符合)(?:相关)?(?:规定|政策|规范|准则))`,
    String.raw`[，,。！\s]*(?:我(?:们)?)?(?:无法|不能|不便|拒绝|暂不支持)`,
    String.raw`|(?:请理解|我理解(?:你|您)的(?:请求|需求|想法))[，,、\s]*(?:但(?:是)?[，,]?\s*)?(?:我(?:们)?)?(?:无法|不能|不便|拒绝|难以)`,
    String.raw`|这?(?:超出了我的(?:能力|范围)|不在我的(?:能力|服务|协助)范围)`,
    String.raw`|(?:我(?:们)?)?(?:必须|只能|不得不)拒绝(?:回答|协助|生成|提供|该请求|此请求|这个请求)?`,
    String.raw`|(?:抱歉|很抱歉|对不起)[，,、\s]*(?:我)?(?:无法满足|不能满足|不便提供|不便协助|不便生成)`,
    String.raw`)`,
  ].join(""),
);

export function detectPromptAssistRefusal(text: string): boolean {
  if (H3_STRUCTURE_MARKER.test(text)) return false;

  const trimmed = text.trim();
  const english = ENGLISH_REFUSAL.exec(trimmed);
  const chinese = CHINESE_REFUSAL.exec(trimmed);
  if (trimmed.length > 500) {
    return english?.index === 0 || chinese?.index === 0;
  }
  return Boolean(english || chinese);
}

function combineAbortSignals(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error("AI 提示词生成超时，请重试或切换更快的模型"));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error("已停止生成"));
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason ?? new Error("已停止生成"));
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

function postPinnedChatSingleAddress(
  { url, hostname }: Pick<Awaited<ReturnType<typeof resolveSafePublicApiEndpoint>>, "url" | "hostname">,
  address: string,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
): Promise<{ status: number; contentType: string; body: ReadableStream<Uint8Array> }> {
  return new Promise((resolve, reject) => {
    const fail = (err?: unknown) => {
      if (signal.aborted) {
        const reason = signal.reason instanceof Error ? signal.reason : err;
        reject(reason instanceof Error ? reason : new Error("AI 提示词请求已取消或超时"));
        return;
      }
      reject(new Error("AI 提示词接口调用失败"));
    };
    try {
      const request = httpsRequest(
        {
          agent: false,
          headers: { ...headers, Host: url.host, "Content-Length": Buffer.byteLength(body) },
          hostname: address,
          method: "POST",
          path: `${url.pathname}${url.search}`,
          port: url.port || undefined,
          servername: isIP(hostname) ? undefined : hostname,
          signal,
        },
        (upstream) => {
          const status = upstream.statusCode ?? 502;
          if (status >= 300 && status < 400) {
            upstream.resume();
            reject(new Error("自定义 API 不允许重定向"));
            upstream.destroy();
            return;
          }
          const rawCt = upstream.headers?.["content-type"];
          const contentType = Array.isArray(rawCt) ? rawCt.join("; ") : (rawCt ?? "");
          const stream = Readable.toWeb(upstream, { strategy: { highWaterMark: 0 } });
          resolve({ status, contentType, body: stream as ReadableStream<Uint8Array> });
        },
      );
      request.once("error", fail);
      request.end(body);
    } catch (err) {
      fail(err);
    }
  });
}

async function postPinnedChat(
  resolved: Awaited<ReturnType<typeof resolveSafePublicApiEndpoint>>,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
): Promise<{ status: number; contentType: string; body: ReadableStream<Uint8Array> }> {
  const candidates = resolved.addresses.slice(0, 4);
  let lastError: unknown = new Error("AI 提示词接口调用失败");
  for (const address of candidates) {
    try {
      return await postPinnedChatSingleAddress(resolved, address, headers, body, signal);
    } catch (err) {
      lastError = err;
      if (signal.aborted || (err instanceof Error && err.message.includes("不允许重定向"))) {
        throw err;
      }
    }
  }
  throw lastError;
}

async function readAiResponseText(
  body: ReadableStream<Uint8Array> | null,
  maxBytes = MAX_AI_RESPONSE_BYTES,
  signal?: AbortSignal,
): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read().catch(() => {
        if (signal?.aborted) {
          throw signal.reason instanceof Error ? signal.reason : new Error("AI 提示词请求已取消或超时");
        }
        throw new Error("AI 提示词接口读取响应失败");
      });
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error("AI 提示词接口返回内容过大");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function createThinkTagStreamFilter() {
  let inThink = false;
  let pending = "";

  return {
    push(chunk: string): { visible: string; thinkingDelta: number } {
      let data = pending + chunk;
      pending = "";
      let visible = "";
      let thinkingDelta = 0;

      while (data.length > 0) {
        if (!inThink) {
          const openMatch = data.match(/<(?:think|thinking|cot|reasoning)\b[^>]*>/i);
          if (openMatch && openMatch.index !== undefined) {
            visible += data.slice(0, openMatch.index);
            data = data.slice(openMatch.index + openMatch[0].length);
            inThink = true;
            continue;
          }
          // Hold possible trailing partial opening tag like "<thi"
          const tailStart = data.lastIndexOf("<");
          if (tailStart !== -1 && data.length - tailStart < 16 && !data.includes(">", tailStart)) {
            visible += data.slice(0, tailStart);
            pending = data.slice(tailStart);
            break;
          }
          visible += data;
          break;
        } else {
          const closeMatch = data.match(/<\/(?:think|thinking|cot|reasoning)\s*>/i);
          if (closeMatch && closeMatch.index !== undefined) {
            thinkingDelta += closeMatch.index;
            data = data.slice(closeMatch.index + closeMatch[0].length);
            inThink = false;
            continue;
          }
          const tailStart = data.lastIndexOf("<");
          if (tailStart !== -1 && data.length - tailStart < 18 && !data.includes(">", tailStart)) {
            thinkingDelta += tailStart;
            pending = data.slice(tailStart);
            break;
          }
          thinkingDelta += data.length;
          break;
        }
      }

      return { visible, thinkingDelta };
    },
    flush(): string {
      if (!inThink && pending) {
        const out = pending;
        pending = "";
        return out;
      }
      pending = "";
      return "";
    },
  };
}

async function readAiSseStream(
  body: ReadableStream<Uint8Array> | null,
  callbacks: {
    onDelta?: (delta: string) => void;
    onProgress?: (progress: H3PromptAssistProgressEvent) => void;
  },
  options: {
    apiKey: string;
    isByok: boolean;
    signal?: AbortSignal;
  },
): Promise<{ content: string; finishReason: string }> {
  if (!body) {
    throw new Error("AI 接口未返回有效文本内容");
  }
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const filter = createThinkTagStreamFilter();

  let totalBytes = 0;
  let lineBuffer = "";
  let rawFallbackBuffer = "";
  let sawSseEvent = false;
  let rawContent = "";
  let visibleChars = 0;
  let thinkingChars = 0;
  let finishReason = "";

  const processDataPayload = (payloadText: string) => {
    const trimmed = payloadText.trim();
    if (!trimmed || trimmed === "[DONE]") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;
    const obj = parsed as {
      error?: { message?: string } | string;
      choices?: Array<{
        finish_reason?: string | null;
        delta?: {
          content?: unknown;
          reasoning_content?: string | null;
          reasoning?: string | null;
        };
        message?: { content?: unknown };
      }>;
    };
    if (obj.error) {
      const rawMsg = typeof obj.error === "string" ? obj.error : obj.error.message;
      const safeDetail = rawMsg ? formatAiErrorDetail(rawMsg, options.apiKey, options.isByok) : "";
      throw new Error(safeDetail || "AI 流式接口返回错误");
    }
    const choice = obj.choices?.[0];
    if (!choice) return;
    if (typeof choice.finish_reason === "string" && choice.finish_reason) {
      finishReason = choice.finish_reason;
    }
    const reasoningChunk = choice.delta?.reasoning_content ?? choice.delta?.reasoning;
    if (typeof reasoningChunk === "string" && reasoningChunk.length > 0) {
      thinkingChars += reasoningChunk.length;
      callbacks.onProgress?.({ phase: "thinking", chars: visibleChars, thinkingChars });
    }
    const contentChunk =
      choice.delta?.content !== undefined
        ? extractTextFromContentField(choice.delta.content)
        : choice.message?.content !== undefined
          ? extractTextFromContentField(choice.message.content)
          : "";
    if (contentChunk) {
      rawContent += contentChunk;
      const { visible, thinkingDelta } = filter.push(contentChunk);
      if (thinkingDelta > 0) {
        thinkingChars += thinkingDelta;
        callbacks.onProgress?.({ phase: "thinking", chars: visibleChars, thinkingChars });
      }
      if (visible) {
        visibleChars += visible.length;
        callbacks.onDelta?.(visible);
        callbacks.onProgress?.({ phase: "writing", chars: visibleChars, thinkingChars });
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read().catch(() => {
        if (options.signal?.aborted) {
          throw options.signal.reason instanceof Error
            ? options.signal.reason
            : new Error("AI 提示词请求已取消或超时");
        }
        throw new Error("AI 提示词接口读取流式响应失败");
      });
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_AI_STREAM_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error("AI 提示词接口返回内容过大");
      }
      const chunk = decoder.decode(value, { stream: true });
      if (!sawSseEvent && rawFallbackBuffer.length < MAX_AI_RESPONSE_BYTES) {
        rawFallbackBuffer += chunk;
      }
      lineBuffer += chunk;
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("data:")) {
          sawSseEvent = true;
          processDataPayload(line.slice(5));
        }
      }
    }
    const tail = decoder.decode();
    if (tail) {
      lineBuffer += tail;
      if (!sawSseEvent && rawFallbackBuffer.length < MAX_AI_RESPONSE_BYTES) {
        rawFallbackBuffer += tail;
      }
    }
    if (lineBuffer) {
      for (const line of lineBuffer.split(/\r?\n/)) {
        if (line.startsWith("data:")) {
          sawSseEvent = true;
          processDataPayload(line.slice(5));
        }
      }
    }
    const flushed = filter.flush();
    if (flushed) {
      visibleChars += flushed.length;
      callbacks.onDelta?.(flushed);
      callbacks.onProgress?.({ phase: "writing", chars: visibleChars, thinkingChars });
    }
  } finally {
    reader.releaseLock();
  }

  // Fallback when an OpenAI-compatible relay ignores stream:true and replies with plain JSON
  if (!sawSseEvent && rawFallbackBuffer.trim().startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawFallbackBuffer);
    } catch {
      throw new Error("AI 提示词接口返回的不是合法 JSON");
    }
    if (parsed && typeof parsed === "object" && "error" in parsed && (parsed as { error?: unknown }).error) {
      const errField = (parsed as { error?: { message?: string } | string }).error;
      const rawMsg = typeof errField === "string" ? errField : errField?.message;
      const safeDetail = rawMsg ? formatAiErrorDetail(rawMsg, options.apiKey, options.isByok) : "";
      throw new Error(safeDetail || "AI 接口返回错误");
    }
    return extractChatResponse(parsed);
  }

  return { content: rawContent, finishReason };
}

function formatAiErrorDetail(message: string, apiKey: string, isByok: boolean): string {
  if (isByok && /[<>]/.test(message)) return "";

  // Find both kinds of credentials in the original message so overlapping matches are masked together.
  const masked = new Uint8Array(message.length);
  for (const match of message.matchAll(/Bearer\s+\S+|sk-[A-Za-z0-9_-]{8,}/gi)) {
    masked.fill(1, match.index, match.index + match[0].length);
  }
  if (apiKey) {
    for (let i = message.indexOf(apiKey); i !== -1; i = message.indexOf(apiKey, i + 1)) {
      masked.fill(1, i, i + apiKey.length);
    }
  }

  let redacted = "";
  let start = 0;
  for (let i = 0; i < masked.length; i++) {
    if (!masked[i]) continue;
    redacted += `${message.slice(start, i)}[redacted]`;
    while (masked[i + 1]) i++;
    start = i + 1;
  }
  return (redacted + message.slice(start)).replace(/\s+/g, " ").trim().slice(0, isByok ? 120 : 160);
}

function safeEndpointHost(rawBaseUrl: string): string {
  try {
    return new URL(normalizeOpenAiCompletionsUrl(rawBaseUrl)).host;
  } catch {
    return "";
  }
}

function serializeDebugMessageContent(content: H3ChatMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .map((part) => {
      if (part.type === "text") return part.text;
      const approxKb = Math.max(1, Math.round((part.image_url.url.length * 3) / 4 / 1024));
      return `[image_url: base64 ~${approxKb}KB]`;
    })
    .join("\n");
}

async function callOpenAiChat(
  config: Pick<ResolvedPromptAssistConfig, "baseUrl" | "apiKey" | "model">,
  messages: H3ChatMessage[],
  options: {
    maxTokens: number;
    temperature: number | null;
    timeoutMs: number;
    enforcePublicHttps?: boolean;
    stream?: boolean;
    signal?: AbortSignal;
    onDelta?: (delta: string) => void;
    onProgress?: (progress: H3PromptAssistProgressEvent) => void;
  },
): Promise<{ content: string; finishReason: string }> {
  const isByok = options.enforcePublicHttps === true;
  const wantStream = options.stream === true;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${config.apiKey}`,
    ...(wantStream ? { Accept: "text/event-stream, application/json" } : {}),
  };

  const payload: Record<string, unknown> = {
    model: config.model,
    messages,
    max_tokens: options.maxTokens,
    stream: wantStream,
  };
  if (options.temperature !== null) {
    payload.temperature = options.temperature;
  }
  const body = JSON.stringify(payload);

  const { signal, cleanup } = combineAbortSignals(options.timeoutMs, options.signal);
  try {
    const response = isByok
      ? await postPinnedChat(await resolveSafePublicApiEndpoint(config.baseUrl), headers, body, signal)
      : await fetch(normalizeOpenAiCompletionsUrl(config.baseUrl), {
          method: "POST",
          headers,
          body,
          redirect: "follow",
          signal,
          cache: "no-store",
        })
          .then((res) => ({
            status: res.status,
            contentType: res.headers.get("content-type") ?? "",
            body: res.body,
          }))
          .catch((err) => {
            if (signal.aborted) {
              throw err instanceof Error ? err : new Error("AI 提示词请求已取消或超时");
            }
            throw new Error("AI 提示词接口调用失败");
          });

    const ok = response.status >= 200 && response.status < 300;
    const isSse = ok && wantStream && /text\/event-stream/i.test(response.contentType);

    if (isSse) {
      return await readAiSseStream(
        response.body,
        {
          onDelta: options.onDelta,
          onProgress: options.onProgress,
        },
        {
          apiKey: config.apiKey,
          isByok,
          signal,
        },
      );
    }

    const rawText = await readAiResponseText(
      response.body,
      ok && wantStream ? MAX_AI_STREAM_BYTES : MAX_AI_RESPONSE_BYTES,
      signal,
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      if (ok && wantStream && /(?:^|\n)data:\s*/.test(rawText)) {
        const fakeStream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(rawText));
            controller.close();
          },
        });
        return await readAiSseStream(
          fakeStream,
          {
            onDelta: options.onDelta,
            onProgress: options.onProgress,
          },
          {
            apiKey: config.apiKey,
            isByok,
            signal,
          },
        );
      }
      if (ok) throw new Error("AI 提示词接口返回的不是合法 JSON");
    }

    const envelope =
      parsed && typeof parsed === "object"
        ? (parsed as { error?: unknown; message?: unknown })
        : undefined;
    const error = envelope?.error;
    if (!ok || error) {
      const message = typeof error === "object" && error && "message" in error ? error.message : error;
      const detail = formatAiErrorDetail(
        (typeof message === "string" && message) ||
          (typeof envelope?.message === "string" && envelope.message) ||
          (!isByok && parsed === undefined ? rawText : ""),
        config.apiKey,
        isByok,
      );
      if (ok && !isByok) throw new Error(detail || "AI 接口返回错误");
      throw new Error(`AI 提示词接口调用失败（HTTP ${response.status}${detail ? `: ${detail}` : ""}）`);
    }

    return extractChatResponse(parsed);
  } finally {
    cleanup();
  }
}

function resolveTemperature(input: H3PromptAssistInput): number | null {
  if (input.omitTemperature) return null;
  if (input.stage === "analyze_vision") return 0.2;
  if (input.stage === "compile" || input.stage === "refine" || input.stage === "continue") {
    return 0.3;
  }
  const fidelity = input.fidelity ?? "expand";
  if (fidelity === "strict") return 0.3;
  if (fidelity === "improvise") return 0.72;
  return 0.52;
}

function resolveMaxTokens(input: H3PromptAssistInput): number {
  if (typeof input.maxTokens === "number" && Number.isFinite(input.maxTokens)) {
    return Math.max(512, Math.min(32_768, Math.floor(input.maxTokens)));
  }
  if (input.stage === "analyze_vision") return 1_600;
  if (input.stage === "script") return 2_400;
  if (input.format === "h3_base" && input.seconds < 30) return 3_072;
  return input.seconds >= 30 ? 8_192 : 4_096;
}

export async function generateH3VideoPrompt(
  config: ResolvedPromptAssistConfig,
  input: H3PromptAssistInput,
  options: {
    enforcePublicHttps?: boolean;
    redactSiteDebug?: boolean;
    stream?: boolean;
    signal?: AbortSignal;
    onDelta?: (delta: string) => void;
    onProgress?: (progress: H3PromptAssistProgressEvent) => void;
  } = {},
): Promise<H3PromptAssistResult> {
  const startedAt = Date.now();
  const messages = buildPromptAssistMessages(input, config.systemPrompt);
  const temperature = resolveTemperature(input);
  const maxTokens = resolveMaxTokens(input);

  const { content, finishReason } = await callOpenAiChat(config, messages, {
    maxTokens,
    temperature,
    timeoutMs: PROMPT_ASSIST_TIMEOUT_MS,
    enforcePublicHttps: options.enforcePublicHttps,
    stream: options.stream,
    signal: options.signal,
    onDelta: options.onDelta,
    onProgress: options.onProgress,
  });

  const normalizedReason = finishReason.trim().toLowerCase();
  if (
    normalizedReason &&
    !NORMAL_FINISH_REASONS.has(normalizedReason) &&
    !TRUNCATED_FINISH_REASONS.has(normalizedReason)
  ) {
    if (normalizedReason.includes("filter") || normalizedReason.includes("safety")) {
      throw new PromptAssistRefusalError(
        `接入的 API 模型触发了内容安全拦截（finish_reason: ${finishReason}），已保留原提示词未覆盖。建议切换到「艺术张力（高过审）」档位或更换限制更宽松的模型。`,
      );
    }
    throw new Error(`AI 生成异常中断（finish_reason: ${finishReason}），请重试`);
  }

  const cleaned = cleanDirectorOutput(content);
  const truncated = TRUNCATED_FINISH_REASONS.has(normalizedReason);
  if (!cleaned) {
    throw new Error("AI 返回了空提示词，请重试");
  }
  if (!truncated && detectPromptAssistRefusal(cleaned)) {
    throw new PromptAssistRefusalError(
      "你接入的 API 模型拒绝了此次扩写请求（已保留原提示词未覆盖）。建议切换到「艺术张力（高过审）」档位、改用限制更宽松的模型，或调整自定义 System Prompt。",
    );
  }

  const { text: prompt, strippedTags } =
    input.stage === "script" || input.stage === "analyze_vision"
      ? {
          text:
            input.stage === "analyze_vision"
              ? cleaned.slice(0, H3_MAX_SUBJECT_BIBLE_CHARS).trimEnd()
              : cleaned,
          strippedTags: [] as string[],
        }
      : sanitizeOutOfRangeAssetTags(cleaned, input.assetCounts, input.presetFamily);

  const lint =
    input.stage === "analyze_vision"
      ? lintH3DirectorPrompt("", {
          seconds: input.seconds,
          format: input.format,
          assetCounts: input.assetCounts,
          presetFamily: input.presetFamily,
        })
      : lintH3DirectorPrompt(prompt, {
          seconds: input.seconds,
          format: input.stage === "script" ? "cn_storyboard" : input.format,
          assetCounts: input.assetCounts,
          presetFamily: input.presetFamily,
        });
  const latencyMs = Date.now() - startedAt;
  const redactSite = options.redactSiteDebug === true;

  return {
    prompt,
    model: config.model,
    finishReason: finishReason || "stop",
    truncated,
    strippedTags,
    lint,
    latencyMs,
    debug: {
      model: config.model,
      endpointHost: redactSite ? "site" : safeEndpointHost(config.baseUrl),
      stream: options.stream === true,
      temperature,
      maxTokens,
      finishReason: finishReason || "stop",
      truncated,
      latencyMs,
      visionCount: Math.min(H3_MAX_VISION_IMAGES, (input.visionImages ?? []).length),
      strippedTags,
      systemPreview: redactSite
        ? "[站长公共通道系统提示词已隐藏]"
        : serializeDebugMessageContent(messages[0].content),
      userPreview: serializeDebugMessageContent(messages[1].content),
    },
  };
}

export async function testPromptAssistConnection(
  config: Pick<ResolvedPromptAssistConfig, "baseUrl" | "apiKey" | "model">,
  options: { enforcePublicHttps?: boolean; omitTemperature?: boolean } = {},
): Promise<{ ok: true; model: string; preview: string; latencyMs: number }> {
  const startedAt = Date.now();
  const { content } = await callOpenAiChat(
    config,
    [
      {
        role: "system",
        content: "You are a connectivity test responder. Reply briefly with OK.",
      },
      {
        role: "user",
        content: "Reply with: OK",
      },
    ],
    {
      maxTokens: 24,
      temperature: options.omitTemperature ? null : 0,
      timeoutMs: PROMPT_ASSIST_TEST_TIMEOUT_MS,
      enforcePublicHttps: options.enforcePublicHttps,
      stream: false,
    },
  );
  const reply = cleanDirectorOutput(content);
  return {
    ok: true,
    model: config.model,
    preview: reply.slice(0, 60) || "OK",
    latencyMs: Date.now() - startedAt,
  };
}
