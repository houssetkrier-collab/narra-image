import "server-only";

import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

import { isPrivateAddress } from "@/lib/server/safe-remote-url";

import { formatPromptAssetTag, type H3PresetFamily } from "./catalog";
import type { ResolvedPromptAssistConfig } from "./config";
import {
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  type H3AdultMode,
  type H3PromptAssistStage,
  type H3PromptOutputFormat,
  type H3PromptStyleId,
} from "./prompt-assist-shared";

export {
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  type H3AdultMode,
  type H3PromptAssistStage,
  type H3PromptOutputFormat,
  type H3PromptStyleId,
};

export type H3PromptAssistInput = {
  idea: string;
  stage: H3PromptAssistStage;
  format: H3PromptOutputFormat;
  style: H3PromptStyleId;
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
  currentPrompt?: string;
  draftScript?: string;
};

const PROMPT_ASSIST_TIMEOUT_MS = 60_000;
const PROMPT_ASSIST_TEST_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_CHARS = 3950;
const MAX_AI_RESPONSE_BYTES = 256 * 1024;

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

const STYLE_HINTS: Record<H3PromptStyleId, string> = {
  cinematic: "电影大片质感：强调大画幅景深层次、真实光源色温、克制调度与高质感视听留白。",
  short_drama: "竖屏/横屏短剧节奏：前 3 秒立刻抛冲突或情绪钩子，台词干脆有反转，近景微表情与情绪递进强。",
  anime: "精致二次元/国风动画：明确赛璐璐或厚涂光影、动态线条与发丝衣摆惯性，配乐氛围鲜明。",
  action: "高动态动作打戏：严格写清站位→起手→攻击路径→真实接触/格挡→受击重心偏移→反击恢复稳态，杜绝瞬移和武器复制。",
  commercial: "高端商业广告：强调材质高光、慢动作细节、节奏精准的剪辑切点与干净利落的产品/画面记忆点。",
  documentary: "纪实写实风格：自然光、手持微晃或跟拍、真实环境底噪与松弛自然的人声表演，减少刻意配乐。",
  sensual: "性感氛围：用暖色明暗对照光勾勒轮廓，以慢推镜和浅景深捕捉织物纹理与肌肤质感，细写停留的视线与呼吸微变化，配以近距离环境声与轻柔 ASMR 声效。",
};

const H3_PHYSICAL_CONTINUITY_INSTRUCTIONS = `- Limb and hand continuity: Define clear limb boundaries, continuous hand-contact trajectories, natural fabric tension and folds, and stable body proportions in close contact. Avoid fused torsos and extra fingers.
- Face and identity lock: When reference assets are provided, bind each character to their supplied tag and lock their screen side (left/right), distinct hair and wardrobe anchors, and shot ownership across cuts. Keep faces and identities distinct.
- Layered soundscape: Keep close-mic breath and soft whispers (<d>[Chinese] ...</d> when called for by the format), delicate fabric rustle, room tone, and understated music on separate audible layers.`;

const ADULT_ARTISTIC_MODE_INSTRUCTIONS = `【18+ Art-House Direction】
- Strictly consenting adult characters (18+) only. Never depict minors or non-consensual content.
- Render mature romantic or sensual intent as art-house cinema. Use warm/cool chiaroscuro, rim-lit silhouettes, satin, silk or lace draping, and small highlights on skin and water. Use shallow-depth-of-field slow push-ins on collarbone, neck, gaze or lip micro-expressions, with lingering eye contact and a measured breathing cadence.
${H3_PHYSICAL_CONTINUITY_INSTRUCTIONS}
- Preserve every required MiniMax H3 structural section, timestamp rule, <d>[Chinese] ...</d> dialogue rule, and @图片N reference binding rule as specified in the selected output format above.
- Output ONLY the clean final prompt text without disclaimers.`;

const ADULT_EXPLICIT_MODE_INSTRUCTIONS = `【18+ Direct Realism】
- Strictly consenting adult characters (18+) only. Never depict minors or non-consensual content.
- Faithfully and directly expand the user's mature, intimate, boudoir, or explicit visual direction without euphemistic softening. Use concrete MiniMax H3 cinematography: lighting, framing, wardrobe and draping, posture, tactile micro-movements, gaze, breathing, and an intimate vocal and ambient soundscape.
${H3_PHYSICAL_CONTINUITY_INSTRUCTIONS}
- Preserve every required MiniMax H3 structural section, timestamp rule, <d>[Chinese] ...</d> dialogue rule, and @图片N reference binding rule as specified in the selected output format above.
- Output ONLY the clean final prompt text without disclaimers.`;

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
  return { endpoint, url, hostname, addresses };
}

export async function assertSafePublicApiUrl(rawUrl: string): Promise<string> {
  return (await resolveSafePublicApiEndpoint(rawUrl)).endpoint;
}

function buildAssetTagList(
  presetFamily: H3PresetFamily,
  counts: H3PromptAssistInput["assetCounts"],
): {
  hasAnyRefs: boolean;
  imageTags: string[];
  videoTags: string[];
  audioTags: string[];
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
      summaryText: "无已上传参考素材（纯文生视音频 T2VA 模式，严禁输出任何 @图片 / <Picture> / @视频 / @音频 标签）",
    };
  }

  const parts: string[] = [];
  if (imageTags.length > 0) parts.push(`参考图 ${imageTags.length} 张：${imageTags.join("、")}`);
  if (videoTags.length > 0) parts.push(`参考视频 ${videoTags.length} 条：${videoTags.join("、")}`);
  if (audioTags.length > 0) parts.push(`参考音频 ${audioTags.length} 段：${audioTags.join("、")}`);
  return {
    hasAnyRefs: true,
    imageTags,
    videoTags,
    audioTags,
    summaryText: parts.join("；"),
  };
}

function buildFormatInstructions(
  input: H3PromptAssistInput,
  assets: ReturnType<typeof buildAssetTagList>,
): string {
  if (input.stage === "script") {
    return [
      "【当前阶段：第一阶段 · 中文分镜剧本确认】",
      "请先用简体中文输出一份清晰易审阅的分镜剧本，供用户确认剧情、节奏与台词（本阶段不要输出英文 H3 字段名如 subject_definitions 或 integrated_multimodal_description）。",
      "结构包含：",
      "1. 画面风格与主体绑定（若已上传参考素材，明确写出每个素材标签对应的角色/场景/声音职责）。",
      `2. 按 ${input.seconds} 秒拆分的时间轴分镜（例如 [0-4s]、[4-9s]...），每镜写清：景别运镜、动作与微表情、光影细节、声效，以及完整中文台词（每句台词标明说话人、音色/语速/情绪，保证上下文问答闭合）。`,
      "3. 整体环境声场与背景配乐方案。",
      "输出纯文本，总字数 300-650 字，精炼好读，方便用户微调后再编译为 H3 执行词。",
    ].join("\n");
  }

  if (input.format === "cn_storyboard") {
    return [
      "【目标输出格式：中文导演分镜提示词（直接提交 H3）】",
      "- 全文使用简体中文纯文本，直接可复制到 H3 提示词框，不要任何开场白或 Markdown 标记。",
      assets.hasAnyRefs
        ? `- 开头先用 1 句话精准锚定已上传素材标签（${[...assets.imageTags, ...assets.videoTags, ...assets.audioTags].join("、")}）分别负责的外观、场景、运镜或音色，防串脸防漂移。`
        : "- 无参考素材，不要编造任何素材标签。",
      `- 按 ${input.seconds} 秒精确切分时间轴镜头（如 [0-4s]、[4-8s]...），每镜包含景别运镜、人物动作/微表情/物理细节、光影氛围、同步音效与中文对白（标明说话人音色与情绪，旁白需注明人物嘴唇保持闭合）。`,
      "- 末尾另起两行收尾：",
      "环境声场：...",
      "背景配乐：...",
      `- 字数控制在 ${input.seconds >= 30 ? "450-850" : "260-480"} 字。`,
    ].join("\n");
  }

  if (!assets.hasAnyRefs) {
    return [
      "【Target Output Format: Official MiniMax H3 Base Mode (T2VA, 3 Core Sections)】",
      "Write the structural sections in concise, vivid English; preserve spoken dialogue/lyrics verbatim in their original language (e.g. Chinese) inside <d>[Chinese] ...</d>, and keep visible on-screen signs in English double quotes verbatim (e.g. \"营业中\").",
      "Output EXACTLY these 3 fields in this exact order, separated by a blank line:",
      "integrated_multimodal_description: [Shot 1] <Visual style & opening framing...> [Shot 2] At 00:04.000, the camera cuts to ...",
      "",
      "overall_soundscape: <1-4 English sentences summarizing ambient & physical action sounds across the whole clip; do not repeat dialogue.>",
      "",
      "non_diegetic_music: <1-3 English sentences on instrumentation, tempo, rhythm, and dynamics, or N/A if no score.>",
      "",
      "Rules:",
      `- [Shot 1] has NO timestamp; subsequent shots start with strictly increasing timestamps within ${input.seconds}.000s like [Shot 2] At 00:04.000, the camera cuts to...`,
      "- Assign stable speaker IDs (S1), (S2) only to characters who vocalize; format dialogue as: <speaker description> (S1) says: <d>[Chinese] ...</d>.",
      "- For voiceover, write: says in an off-screen voiceover: <d>[Chinese] ...</d> while his/her lips remain completely closed.",
      "- Use <scenetrans> if one line crosses a cut.",
      `- Target total length: ${input.seconds >= 30 ? "450-750" : "280-460"} English words (never exceed 3500 chars).`,
    ].join("\n");
  }

  const availableTags = [...assets.imageTags, ...assets.videoTags, ...assets.audioTags].join(", ");
  return [
    "【Target Output Format: Official MiniMax H3 Full-Reference Mode (Ref2VA, 6 Sections)】",
    "Write all six sections in concise, vivid English; preserve spoken dialogue/lyrics verbatim in their original language inside <d>[Chinese] ...</d>, and keep visible on-screen text in English double quotes verbatim.",
    `CRITICAL ASSET TAG BINDING: In subject_definitions, bind each <Subject N> / audio reference strictly to the exact uploaded tags provided by the platform (${availableTags}). Never invent extra tags. If multiple images show the same character, unify them into one <Subject N>.`,
    "Output EXACTLY these 6 sections in this exact order:",
    "subject_definitions:",
    "<Subject 1> is ... (citing the exact provided tag, e.g. " + (assets.imageTags[0] || availableTags) + ")",
    "",
    "summary:",
    "[reference generation] <1 short paragraph summarizing the target video and reference roles>",
    "",
    "retention_analysis:",
    "<Subject 1> (appears in [Shot 1], ...): fully_preserved - <what features stay locked>",
    "(Use ONLY official markers: fully_preserved / partially_preserved / attribute_transfer / weak_reference for visuals; fully_copy / partially_copy / reference / weak_reference for audio.)",
    "",
    "detailed_description:",
    "<1-2 sentences setting overall visual style & lighting before [Shot 1].>",
    "[Shot 1] ... [Shot 2] At 00:04.500, the shot cuts to ...",
    "",
    "overall_soundscape:",
    "<1-4 English sentences summarizing ambient & physical sounds>",
    "",
    "non_diegetic_music:",
    "<1-3 English sentences describing audience-only score, or N/A>",
    "",
    "Rules:",
    `- Keep all shot cut timestamps strictly increasing and within ${input.seconds}.000s.`,
    "- Use <Subject N> (S1) when a defined subject speaks; write dialogue as <d>[Chinese] ...</d>. For voiceover, state that the on-screen character's lips remain completely closed.",
    `- Keep total output under 3600 characters (${input.seconds >= 30 ? "500-750" : "350-520"} words).`,
  ].join("\n");
}

export function buildPromptAssistMessages(
  input: H3PromptAssistInput,
  customSystemPrompt?: string | null,
): Array<{ role: "system" | "user"; content: string }> {
  const customSystem = (customSystemPrompt ?? "").trim();
  const baseSystem = customSystem || H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT;
  const assets = buildAssetTagList(input.presetFamily, input.assetCounts);
  const formatBlock = buildFormatInstructions(input, assets);
  const systemBlocks = [baseSystem, formatBlock];
  const orientation =
    input.width && input.height
      ? input.height > input.width
        ? `竖屏 9:16（${input.width}×${input.height}）`
        : `横屏 16:9（${input.width}×${input.height}）`
      : "默认画幅";

  const userLines: string[] = [
    `出片规格：${input.modeLabel}（${input.seconds} 秒，${orientation}）`,
    `风格倾向：${STYLE_HINTS[input.style]}`,
  ];
  const effectiveAdultMode = resolveAdultMode(input);
  const skipAdultBlock = Boolean(customSystem) && input.skipBuiltInAdultInstructions === true;
  if (effectiveAdultMode !== "off" && !skipAdultBlock) {
    const artistic = effectiveAdultMode === "artistic";
    systemBlocks.push(artistic ? ADULT_ARTISTIC_MODE_INSTRUCTIONS : ADULT_EXPLICIT_MODE_INSTRUCTIONS);
    userLines.push(
      artistic
        ? "创作分级：18+ 艺术张力（仅限成年角色自愿场景，用光影、剪影、眼神和呼吸刻画亲密氛围）"
        : "创作分级：18+ 直白写实（仅限成年角色自愿场景，直接、具体地刻画用户指定的亲密场景与声画细节）",
    );
  }
  userLines.push(`已上传参考素材：${assets.summaryText}`);

  if (input.stage === "compile" && input.draftScript?.trim()) {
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
    if (!trimmedIdea && trimmedCurrent.length <= 160) {
      userLines.push(
        "",
        "用户的一句话创作需求（请以此为核心，完整扩写为符合目标时长与规格的多镜头 H3 视频提示词）：",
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

  return [
    {
      role: "system",
      content: systemBlocks.join("\n\n"),
    },
    {
      role: "user",
      content: userLines.join("\n"),
    },
  ];
}

function extractChatContent(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    throw new Error("AI 接口返回格式异常");
  }
  const obj = payload as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
      };
    }>;
  };
  const content = obj.choices?.[0]?.message?.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  throw new Error("AI 接口未返回有效文本内容");
}

function cleanGeneratedPrompt(raw: string): string {
  let text = raw.trim();
  // Strip accidental surrounding markdown fences if an LLM ignores plain-text instruction
  const fenced = text.match(/^```(?:\w+)?\s*\n([\s\S]*?)\n```$/);
  if (fenced) {
    text = fenced[1].trim();
  }
  if (text.length > MAX_OUTPUT_CHARS) {
    text = text.slice(0, MAX_OUTPUT_CHARS).trimEnd();
  }
  return text;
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

function postPinnedChat(
  { url, hostname, addresses }: Awaited<ReturnType<typeof resolveSafePublicApiEndpoint>>,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
): Promise<{ status: number; body: ReadableStream<Uint8Array> }> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("AI 提示词接口调用失败"));
    try {
      const request = httpsRequest({
        agent: false,
        headers: { ...headers, Host: url.host, "Content-Length": Buffer.byteLength(body) },
        hostname: addresses[0],
        method: "POST",
        path: `${url.pathname}${url.search}`,
        port: url.port || undefined,
        servername: isIP(hostname) ? undefined : hostname,
        signal,
      }, (upstream) => {
        const status = upstream.statusCode ?? 502;
        if (status >= 300 && status < 400) {
          upstream.resume();
          reject(new Error("自定义 API 不允许重定向"));
          upstream.destroy();
          return;
        }
        const stream = Readable.toWeb(upstream, { strategy: { highWaterMark: 0 } });
        resolve({ status, body: stream as ReadableStream<Uint8Array> });
      });
      request.once("error", fail);
      request.end(body);
    } catch {
      fail();
    }
  });
}

async function readAiResponseText(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read().catch(() => {
        throw new Error("AI 提示词接口读取响应失败");
      });
      if (done) break;
      total += value.byteLength;
      if (total > MAX_AI_RESPONSE_BYTES) {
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

async function callOpenAiChat(
  config: Pick<ResolvedPromptAssistConfig, "baseUrl" | "apiKey" | "model">,
  messages: Array<{ role: "system" | "user"; content: string }>,
  options: { maxTokens: number; temperature: number; timeoutMs: number; enforcePublicHttps?: boolean },
): Promise<string> {
  const isByok = options.enforcePublicHttps === true;
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${config.apiKey}`,
  };
  const body = JSON.stringify({
    model: config.model,
    messages,
    temperature: options.temperature,
    max_tokens: options.maxTokens,
    stream: false,
  });
  const signal = AbortSignal.timeout(options.timeoutMs);
  const response = isByok
    ? await postPinnedChat(await resolveSafePublicApiEndpoint(config.baseUrl), headers, body, signal)
    : await fetch(normalizeOpenAiCompletionsUrl(config.baseUrl), {
        method: "POST",
        headers,
        body,
        redirect: "follow",
        signal,
        cache: "no-store",
      }).catch(() => { throw new Error("AI 提示词接口调用失败"); });

  const rawText = await readAiResponseText(response.body);
  const ok = response.status >= 200 && response.status < 300;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    if (ok) throw new Error("AI 提示词接口返回的不是合法 JSON");
  }

  const envelope = parsed && typeof parsed === "object"
    ? parsed as { error?: unknown; message?: unknown }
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

  return cleanGeneratedPrompt(extractChatContent(parsed));
}

export async function generateH3VideoPrompt(
  config: ResolvedPromptAssistConfig,
  input: H3PromptAssistInput,
  options: { enforcePublicHttps?: boolean } = {},
): Promise<{ prompt: string; model: string }> {
  const messages = buildPromptAssistMessages(input, config.systemPrompt);
  const prompt = await callOpenAiChat(config, messages, {
    maxTokens: input.seconds >= 30 ? 2200 : 1600,
    temperature: input.stage === "compile" ? 0.35 : 0.65,
    timeoutMs: PROMPT_ASSIST_TIMEOUT_MS,
    enforcePublicHttps: options.enforcePublicHttps,
  });
  if (!prompt) {
    throw new Error("AI 返回了空提示词，请重试");
  }
  if (detectPromptAssistRefusal(prompt)) {
    throw new PromptAssistRefusalError(
      "你接入的 API 模型拒绝了此次扩写请求（已保留原提示词未覆盖）。建议切换到「艺术张力（高过审）」档位、改用限制更宽松的模型，或调整自定义 System Prompt。",
    );
  }
  return { prompt, model: config.model };
}

export async function testPromptAssistConnection(
  config: Pick<ResolvedPromptAssistConfig, "baseUrl" | "apiKey" | "model">,
  options: { enforcePublicHttps?: boolean } = {},
): Promise<{ ok: true; model: string; preview: string; latencyMs: number }> {
  const startedAt = Date.now();
  const reply = await callOpenAiChat(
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
      temperature: 0,
      timeoutMs: PROMPT_ASSIST_TEST_TIMEOUT_MS,
      enforcePublicHttps: options.enforcePublicHttps,
    },
  );
  return {
    ok: true,
    model: config.model,
    preview: reply.slice(0, 60) || "OK",
    latencyMs: Date.now() - startedAt,
  };
}
