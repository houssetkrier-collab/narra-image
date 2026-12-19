import { formatPromptAssetTag, type H3PresetFamily } from "./catalog";
import { H3_MAX_PROMPT_CHARS, type H3PromptOutputFormat } from "./prompt-assist-shared";

export const H3_DIRECTOR_SECTION_HEADERS = [
  "subject_definitions:",
  "summary:",
  "retention_analysis:",
  "detailed_description:",
  "overall_soundscape:",
  "non_diegetic_music:",
] as const;

export const H3_BASE_SECTION_HEADERS = [
  "integrated_multimodal_description:",
  "overall_soundscape:",
  "non_diegetic_music:",
] as const;

export const H3_SUBPART_SEPARATOR = "---------";

export type H3LintSeverity = "error" | "warn";

export type H3PromptLintIssue = {
  id: string;
  severity: H3LintSeverity;
  message: string;
  autoFixHint: string;
};

export type H3PromptLintResult = {
  status: "ok" | "warn" | "error";
  chars: number;
  softMin: number;
  softMax: number;
  hardMax: number;
  subPartCount: number;
  shotCount: number;
  issues: H3PromptLintIssue[];
};

export type H3ParsedDialogue = {
  speaker: string;
  text: string;
  hanCount: number;
};

export type H3ParsedShot = {
  number: number;
  time: string;
  hasExplicitTime: boolean;
  seconds: number | null;
  summary: string;
  dialogues: H3ParsedDialogue[];
};

export type H3ParsedSubPart = {
  index: number;
  summary: string;
  shots: H3ParsedShot[];
  soundscape: string;
  music: string;
};

export type H3ParsedDirectorPrompt = {
  isDirectorFormat: boolean;
  isBaseFormat: boolean;
  subjects: Array<{ number: string; description: string }>;
  subParts: H3ParsedSubPart[];
};

// Supports both multi-line ref-en.txt (`\n[Shot 2] At 00:05.200, ...`) and inline base-en.txt (`...glow. [Shot 2] At 00:04.500, ...`),
// while avoiding false splits on inline references like `from [Shot 1]`.
const SHOT_BLOCK_RE =
  /\[Shot\s+(\d+)\](?:\s*At\s*(\d{1,2}:\d{2}(?:\.\d{1,3})?|\d+(?:\.\d{1,3})?))?\s*[:,]?\s*([\s\S]*?)(?=(?:\r?\n\s*\[Shot\s+\d+\]|(?<=[.!?。！？"'”’」』>])\s+\[Shot\s+\d+\]|\r?\n\s*(?:SET LOCK|APPEARANCE\s*&|STYLE TAIL|overall_soundscape\s*:)|$))/gi;

const CN_SHOT_RE =
  /\[(\d+(?:\.\d+)?)\s*[-–~至到]\s*(\d+(?:\.\d+)?)\s*s?\]\s*([\s\S]*?)(?=(?:\r?\n\s*\[\d+(?:\.\d+)?\s*[-–~至到]|\r?\n\s*环境声场\s*[:：]|$))/gi;

const DIALOGUE_TAG_RE =
  /(?:(\(S\d+(?:\s*,\s*S\d+)*\))[^<\n]{0,140}?)?<d>(?:\[[^\]]+\]\s*)?([\s\S]*?)<\/d>/gi;

const SUBPART_SPLIT_RE = /^\s*-{9}\s*$/m;

const BUZZWORD_RE =
  /\b(?:masterpiece|best quality|ultra[\s-]?hd|8k|4k ultra|award[\s-]?winning|stunning visuals|cinematic quality|hyper[\s-]?detailed)\b/gi;

const DECORATIVE_DIALOGUE_PUNCT_RE = /(?:~~+|•|●|★|☆|\p{Extended_Pictographic})/u;

export function cleanDirectorOutput(raw: string): string {
  let text = raw
    .replace(/<(think|thinking|cot|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(?:think|thinking|cot|reasoning)\b[^>]*>[\s\S]*$/i, "")
    .trim();

  const closingQuotes: Record<string, string> = {
    '"': '"',
    "'": "'",
    "“": "”",
    "‘": "’",
    "「": "」",
    "『": "』",
  };

  while (text.length > 1) {
    const fenced = text.match(/^`{3,}(?:[\w-]*[ \t]*\r?\n)?([\s\S]*?)\r?\n?`{3,}$/);
    if (fenced) {
      text = fenced[1].trim();
      continue;
    }
    const expectedClose = closingQuotes[text[0]];
    if (expectedClose && text.at(-1) === expectedClose) {
      const inner = text.slice(1, -1);
      if (!inner.includes(text[0]) && !inner.includes(expectedClose)) {
        text = inner.trim();
        continue;
      }
    }
    break;
  }

  if (text.length > H3_MAX_PROMPT_CHARS) {
    text = text.slice(0, H3_MAX_PROMPT_CHARS).trimEnd();
  }
  return text;
}

export function sanitizeOutOfRangeAssetTags(
  text: string,
  counts: { images: number; refVideos: number; refAudios: number },
  presetFamily: H3PresetFamily = "recipe",
): { text: string; strippedTags: string[] } {
  const limits = {
    图片: Math.max(0, counts.images),
    视频: Math.max(0, counts.refVideos),
    音频: Math.max(0, counts.refAudios),
  };
  const strippedTags: string[] = [];

  const cleaned = text.replace(
    /<d>[\s\S]*?<\/d>|@(图片|视频|音频)(\d+)([ \t]?)|<Picture\s+(\d+)>([ \t]?)/gi,
    (
      full,
      cnKind: string | undefined,
      cnNum: string | undefined,
      cnSpace: string | undefined,
      picNum: string | undefined,
      picSpace: string | undefined,
      offset: number,
    ) => {
      if (!cnKind && !picNum) return full;

      if (picNum) {
        const index = Number(picNum);
        const valid = presetFamily === "template" && index >= 1 && index <= limits.图片;
        if (valid) return full;
        strippedTags.push(`<Picture ${picNum}>`);
        return offset > 0 && !/\s/.test(text[offset - 1]) ? (picSpace ?? "") : "";
      }

      const kind = cnKind as keyof typeof limits;
      const index = Number(cnNum);
      const valid =
        index >= 1 &&
        index <= limits[kind] &&
        !(kind === "图片" && presetFamily === "template");
      if (valid) return full;
      strippedTags.push(`@${kind}${cnNum}`);
      return offset > 0 && !/\s/.test(text[offset - 1]) ? (cnSpace ?? "") : "";
    },
  );

  // Clean up empty parentheses left behind after stripping e.g. `<Subject 1> (@图片3):` -> `<Subject 1>:`
  const tidy = cleaned
    .replace(/[ \t]*\(\s*\)/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .trim();

  return { text: tidy, strippedTags };
}

export function splitH3SubParts(text: string, keepEmpty = false): string[] {
  const parts = text.split(SUBPART_SPLIT_RE).map((part) => part.trim());
  return keepEmpty ? parts : parts.filter(Boolean);
}

export function extractDirectorSection(text: string, startHeader: string, nextHeader?: string): string {
  const escapedStart = startHeader.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const endPattern = nextHeader
    ? `(?=\\r?\\n\\s*${nextHeader.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|$)`
    : "$";
  const match = text.match(new RegExp(`(?:^|\\r?\\n)\\s*${escapedStart}([\\s\\S]*?)${endPattern}`, "i"));
  return match?.[1]?.trim() ?? "";
}

export function isH3BasePrompt(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    /^\s*integrated_multimodal_description:/im.test(trimmed) &&
    !/^\s*subject_definitions:/im.test(trimmed)
  );
}

export function isH3DirectorPrompt(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return /^(?:subject_definitions:|detailed_description:|integrated_multimodal_description:|<Subject\s+\d+>|\[Shot\s+\d+\](?:\s*At\s+\d|\s*[:\w]))/im.test(
    trimmed,
  );
}

export function parseTimecodeToSeconds(raw: string): number | null {
  const trimmed = raw.trim().replace(/[:.,]+$/, "");
  if (!trimmed) return null;
  const parts = trimmed.split(":");
  if (parts.some((p) => p.length === 0)) return null;
  if (parts.length === 1) {
    const num = Number(parts[0]);
    return Number.isFinite(num) ? num : null;
  }
  if (parts.length === 2) {
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs)) return null;
    return mins * 60 + secs;
  }
  if (parts.length === 3) {
    const hours = Number(parts[0]);
    const mins = Number(parts[1]);
    const secs = Number(parts[2]);
    if (!Number.isFinite(hours) || !Number.isFinite(mins) || !Number.isFinite(secs)) return null;
    return hours * 3600 + mins * 60 + secs;
  }
  return null;
}

export function countHanChars(text: string): number {
  return (text.match(/\p{Script=Han}/gu) ?? []).length;
}

export function parseH3DirectorPrompt(text: string): H3ParsedDirectorPrompt {
  const trimmed = text.trim();
  const directorFormat = isH3DirectorPrompt(trimmed);
  const baseFormat = isH3BasePrompt(trimmed);

  const seenSubjects = new Set<string>();
  const subjects: Array<{ number: string; description: string }> = [];
  for (const match of trimmed.matchAll(/^\s*<Subject\s+(\d+)>\s*(.*)$/gm)) {
    const number = match[1];
    if (seenSubjects.has(number)) continue;
    seenSubjects.add(number);
    subjects.push({ number, description: match[2].trim() });
  }

  if (directorFormat) {
    const rawParts = splitH3SubParts(trimmed);
    const subParts: H3ParsedSubPart[] = rawParts.map((part, idx) => {
      const detailed =
        extractDirectorSection(part, "detailed_description:", "overall_soundscape:") ||
        extractDirectorSection(part, "integrated_multimodal_description:", "overall_soundscape:") ||
        part;

      const shots: H3ParsedShot[] = [];
      for (const match of detailed.matchAll(SHOT_BLOCK_RE)) {
        const number = Number(match[1]);
        const rawTime = match[2]?.trim() ?? "";
        const hasExplicitTime = rawTime.length > 0;
        const time = rawTime || (number === 1 ? "00:00.000" : "");
        const body = (match[3] ?? "").trim();
        const dialogues: H3ParsedDialogue[] = [];
        for (const dMatch of body.matchAll(DIALOGUE_TAG_RE)) {
          const line = (dMatch[2] ?? "").trim();
          dialogues.push({
            speaker: dMatch[1]?.trim() ?? "",
            text: line,
            hanCount: countHanChars(line),
          });
        }
        const summary = body
          .replace(/<d>[\s\S]*?<\/d>/gi, "「…」")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 120);
        shots.push({
          number,
          time,
          hasExplicitTime,
          seconds: time ? parseTimecodeToSeconds(time) : null,
          summary,
          dialogues,
        });
      }

      const summary = extractDirectorSection(part, "summary:", "retention_analysis:")
        .replace(/\s+/g, " ")
        .slice(0, 140);
      const soundscape = extractDirectorSection(part, "overall_soundscape:", "non_diegetic_music:")
        .split(/\r?\n/, 1)[0]
        ?.trim()
        .slice(0, 140) ?? "";
      const music = extractDirectorSection(part, "non_diegetic_music:")
        .split(/\r?\n/, 1)[0]
        ?.trim()
        .slice(0, 100) ?? "";

      return { index: idx, summary, shots, soundscape, music };
    });

    return { isDirectorFormat: true, isBaseFormat: baseFormat, subjects, subParts };
  }

  // Fallback parser for Chinese storyboard format `[0-4s] ...`
  const cnShots: H3ParsedShot[] = [];
  let seq = 1;
  for (const match of trimmed.matchAll(CN_SHOT_RE)) {
    const startSec = Number(match[1]);
    const body = (match[3] ?? "").trim();
    const cnDialogues: H3ParsedDialogue[] = [];
    for (const qMatch of body.matchAll(/[“「]([^”」]{1,60})[”」]/g)) {
      const line = qMatch[1].trim();
      if (line) {
        cnDialogues.push({ speaker: "", text: line, hanCount: countHanChars(line) });
      }
    }
    cnShots.push({
      number: seq++,
      time: `${match[1]}-${match[2]}s`,
      hasExplicitTime: true,
      seconds: Number.isFinite(startSec) ? startSec : null,
      summary: body.replace(/\s+/g, " ").slice(0, 120),
      dialogues: cnDialogues,
    });
  }
  const soundscape = trimmed.match(/(?:^|\n)环境声场\s*[:：]\s*(.+)/)?.[1]?.trim().slice(0, 140) ?? "";
  const music = trimmed.match(/(?:^|\n)背景配乐\s*[:：]\s*(.+)/)?.[1]?.trim().slice(0, 100) ?? "";

  return {
    isDirectorFormat: false,
    isBaseFormat: false,
    subjects,
    subParts: cnShots.length > 0 ? [{ index: 0, summary: "", shots: cnShots, soundscape, music }] : [],
  };
}

export function lintH3DirectorPrompt(
  text: string,
  options: {
    seconds: number;
    format: H3PromptOutputFormat;
    assetCounts: { images: number; refVideos: number; refAudios: number };
    presetFamily?: H3PresetFamily;
    forbiddenNames?: string[];
  },
): H3PromptLintResult {
  const trimmed = text.trim();
  const chars = trimmed.length;
  const is30s = options.seconds >= 30;
  const isCn = options.format === "cn_storyboard" && !isH3DirectorPrompt(trimmed);
  const isBase = !isCn && (isH3BasePrompt(trimmed) || (options.format === "h3_base" && !/^\s*subject_definitions:/im.test(trimmed)));
  const presetFamily = options.presetFamily ?? "recipe";

  const softMin = isCn ? (is30s ? 400 : 220) : isBase ? (is30s ? 2_000 : 700) : is30s ? 3_200 : 1_400;
  const softMax = isCn ? (is30s ? 1_200 : 700) : isBase ? (is30s ? 6_500 : 3_400) : is30s ? 10_200 : 4_800;
  const hardMax = isCn ? 2_400 : isBase ? (is30s ? 9_000 : 5_200) : is30s ? 12_000 : 6_500;

  const issues: H3PromptLintIssue[] = [];
  const push = (id: string, severity: H3LintSeverity, message: string, autoFixHint: string) => {
    issues.push({ id, severity, message, autoFixHint });
  };

  if (chars === 0) {
    return {
      status: "ok",
      chars: 0,
      softMin,
      softMax,
      hardMax,
      subPartCount: 0,
      shotCount: 0,
      issues: [],
    };
  }

  if (chars > hardMax) {
    push(
      "chars_over_hard_max",
      "error",
      `超过 ${hardMax.toLocaleString()} 字上限（当前 ${chars.toLocaleString()} 字）`,
      `Compress redundant phrasing so total length stays strictly under ${hardMax} characters while keeping all required sections and beats.`,
    );
  } else if (chars > softMax) {
    push(
      "chars_over_soft_max",
      "warn",
      `偏长（建议 ≤ ${softMax.toLocaleString()} 字）`,
      `Tighten verbose sentences to bring length under ${softMax} characters without losing visual anchors or dialogue.`,
    );
  } else if (chars < softMin) {
    push(
      "chars_under_soft_min",
      "warn",
      `偏短（建议 ≥ ${softMin.toLocaleString()} 字，细节可能不够稳）`,
      `Enrich camera blocking, lighting Kelvin, micro-expressions, and physical foley so the prompt reaches at least ${softMin} characters.`,
    );
  }

  // Check asset tags (out-of-range = error, unreferenced uploaded asset = warn)
  const sanitized = sanitizeOutOfRangeAssetTags(trimmed, options.assetCounts, presetFamily);
  if (sanitized.strippedTags.length > 0) {
    const unique = [...new Set(sanitized.strippedTags)];
    push(
      "asset_tag_out_of_range",
      "error",
      `含未上传的越界素材标签：${unique.join("、")}`,
      `Remove out-of-range asset tags (${unique.join(", ")}) and use only actually supplied asset tags.`,
    );
  }

  const missingUploadedTags: string[] = [];
  for (let i = 1; i <= Math.max(0, options.assetCounts.images); i++) {
    const tag = formatPromptAssetTag({ family: presetFamily }, "image", i);
    if (!trimmed.includes(tag)) missingUploadedTags.push(tag);
  }
  for (let i = 1; i <= Math.max(0, options.assetCounts.refVideos); i++) {
    const tag = formatPromptAssetTag({ family: presetFamily }, "video", i);
    if (!trimmed.includes(tag)) missingUploadedTags.push(tag);
  }
  for (let i = 1; i <= Math.max(0, options.assetCounts.refAudios); i++) {
    const tag = formatPromptAssetTag({ family: presetFamily }, "audio", i);
    if (!trimmed.includes(tag)) missingUploadedTags.push(tag);
  }
  if (missingUploadedTags.length > 0) {
    push(
      "asset_tag_unused",
      "warn",
      `已上传但未在提示词中绑定：${missingUploadedTags.join("、")}`,
      `Bind every uploaded reference tag (${missingUploadedTags.join(", ")}) clearly into ${isBase ? "integrated_multimodal_description (or the opening alignment line)" : "subject_definitions and relevant shots"}.`,
    );
  }

  const parsed = parseH3DirectorPrompt(trimmed);
  const totalShots = parsed.subParts.reduce((sum, part) => sum + part.shots.length, 0);

  if (!isCn) {
    const rawSplitCount = trimmed.split(SUBPART_SPLIT_RE).length;
    const subParts = splitH3SubParts(trimmed);
    const requiredHeaders = isBase ? H3_BASE_SECTION_HEADERS : H3_DIRECTOR_SECTION_HEADERS;

    if (is30s && (subParts.length !== 2 || rawSplitCount !== 2)) {
      push(
        "subpart_split_30s",
        "error",
        "30 秒模式需以独立分隔行 --------- 拆成 SUB-PART 1 与 SUB-PART 2 两半段",
        `Restructure the 30s prompt into SUB-PART 1 (0-15s), one standalone --------- line, and SUB-PART 2 (15-30s), each with all ${requiredHeaders.length} required sections and cut timestamps below 00:15.000.`,
      );
    }
    if (!is30s && subParts.length > 1) {
      push(
        "subpart_extra_15s",
        "warn",
        "15 秒模式无需 --------- 双半段分隔行",
        "Merge into one single 15s unit without a --------- separator.",
      );
    }

    for (const [idx, part] of subParts.entries()) {
      const lines = part.split(/\r?\n/).map((line) => line.trim());
      const missing = requiredHeaders.filter(
        (header) => !lines.some((line) => line.toLowerCase().startsWith(header)),
      );
      if (missing.length > 0) {
        const prefix = is30s ? `半段 ${idx + 1} ` : "";
        push(
          `missing_headers_${idx}`,
          "error",
          `${prefix}缺少区块：${missing.join("、")}`,
          `Add the missing required H3 sections (${missing.join(", ")}) in the exact official order.`,
        );
      }

      // Official ref-en.txt §5.4: never write (S1)/(S2) inside retention_analysis
      if (!isBase) {
        const retention = extractDirectorSection(part, "retention_analysis:", "detailed_description:");
        if (retention && /\(S\d+(?:\s*,\s*S\d+)*\)/.test(retention)) {
          const prefix = is30s ? `半段 ${idx + 1} ` : "";
          push(
            `speaker_id_in_retention_${idx}`,
            "warn",
            `${prefix}retention_analysis 不应包含说话人编号 (S1)/(S2)`,
            "Remove (S1)/(S2) speaker IDs from retention_analysis per official MiniMax H3 ref-en.txt rules; keep (Sx) only in subject_definitions audio bindings and detailed_description.",
          );
        }
      }

      // Official base-en.txt §4.6 / Reddit pitfall: never put <d> dialogue into overall_soundscape or non_diegetic_music
      const soundscapeSection = extractDirectorSection(
        part,
        "overall_soundscape:",
        "non_diegetic_music:",
      );
      const musicSection = extractDirectorSection(part, "non_diegetic_music:");
      if (/<d>/i.test(soundscapeSection) || /<d>/i.test(musicSection)) {
        const prefix = is30s ? `半段 ${idx + 1} ` : "";
        push(
          `dialogue_in_soundscape_${idx}`,
          "warn",
          `${prefix}台词标签 <d> 不应出现在声景或配乐区块（易诱发串词/乱张嘴）`,
          "Move all spoken <d> lines (including off-screen voiceover) into detailed_description / integrated_multimodal_description; keep overall_soundscape strictly for ambient sound, foley, and non-verbal audio.",
        );
      }
    }

    // Timecode monotonicity, upper bound, Shot 1 start, and Shot 2+ cut timestamp checks
    const unitMaxSeconds = is30s && parsed.subParts.length === 2 ? 15 : options.seconds;
    for (const part of parsed.subParts) {
      let prevSec = -1;
      let missingCutWarned = false;
      for (const shot of part.shots) {
        const prefix = parsed.subParts.length > 1 ? `半段 ${part.index + 1} ` : "";
        if (shot.number === 1 && shot.seconds !== null && shot.seconds > 0) {
          push(
            `shot1_nonzero_timecode_${part.index}`,
            "warn",
            `${prefix}[Shot 1] 起始时间不为 00:00.000（官方建议首镜不加时间码）`,
            "Remove the non-zero timestamp on [Shot 1] so the opening shot starts cleanly at 0.00s per official MiniMax H3 syntax.",
          );
        }
        if (shot.number >= 2 && !shot.hasExplicitTime && !missingCutWarned) {
          missingCutWarned = true;
          push(
            `missing_cut_timecode_${part.index}_${shot.number}`,
            "warn",
            `${prefix}[Shot ${shot.number}] 缺少切镜时间码（如 At 00:04.500,）`,
            `Add a strictly increasing cut timestamp like "[Shot ${shot.number}] At 00:04.500, the shot cuts to..." below ${unitMaxSeconds}.000s.`,
          );
        }
        if (shot.seconds === null) continue;
        if (shot.seconds < prevSec || (prevSec >= 0 && shot.seconds === prevSec)) {
          push(
            `timecode_order_${part.index}_${shot.number}`,
            "error",
            `${prefix}[Shot ${shot.number}] 时间码 ${shot.time} 未严格递增`,
            `Fix shot timecodes in ${prefix || "the shot timeline"} so every cut timestamp strictly increases from [Shot 1].`,
          );
          break;
        }
        if (shot.seconds >= unitMaxSeconds) {
          push(
            `timecode_overflow_${part.index}_${shot.number}`,
            "error",
            `${prefix}[Shot ${shot.number}] 时间码 ${shot.time} 超出 ${unitMaxSeconds}s 上限`,
            `Keep all shot cut timestamps strictly below ${unitMaxSeconds}.000s (reset SUB-PART 2 timestamps below 00:15.000).`,
          );
          break;
        }
        prevSec = shot.seconds;
      }
    }

    if (totalShots === 0) {
      push(
        "no_shots_detected",
        "error",
        "未检测到 [Shot 1] 分镜结构",
        `Format shots as [Shot 1] ..., [Shot 2] At 00:04.500, the shot cuts to... inside ${isBase ? "integrated_multimodal_description" : "detailed_description"}.`,
      );
    }

    // Non-protocol angle brackets check (includes official <cutoff> / <|cutoff|> tokens)
    const rawTags = trimmed.match(/<[^<>\n]+>/g) ?? [];
    const invalidAngleTags = rawTags.filter(
      (tag) =>
        !/^<(?:Subject\s+\d+|\/?d|scenetrans|cutoff|\|cutoff\||Picture\s+\d+|Video\s+\d+|Audio\s+\d+)>$/i.test(
          tag,
        ),
    );
    if (invalidAngleTags.length > 0) {
      push(
        "invalid_angle_tags",
        "warn",
        `存在非协议尖括号标签（如 ${invalidAngleTags[0]}）`,
        "Remove non-protocol angle-bracket tags; reserve angle brackets strictly for <Subject N>, <d>...</d>, <scenetrans>, <cutoff>, and supplied reference tags.",
      );
    }

    // Dialogue length & punctuation check
    const dialogueMatches = Array.from(trimmed.matchAll(/<d>(?:\[[^\]]+\]\s*)?([\s\S]*?)<\/d>/gi));
    const longDialogues = dialogueMatches
      .map((match) => countHanChars(match[1] ?? ""))
      .filter((n) => n > 18);
    if (longDialogues.length > 0) {
      push(
        "dialogue_too_long",
        "warn",
        `有 ${longDialogues.length} 句中文台词超过 18 字（口型易超时）`,
        "Shorten overly long <d>[Chinese] ...</d> lines to <= 18 Chinese characters each (3-4 chars/sec) or split naturally across two shots.",
      );
    }
    const decorativeDialogues = dialogueMatches.filter((match) =>
      DECORATIVE_DIALOGUE_PUNCT_RE.test(match[1] ?? ""),
    );
    if (decorativeDialogues.length > 0) {
      push(
        "dialogue_decorative_punct",
        "warn",
        `台词内含波浪线/表情/项目符号（官方建议只用基础标点）`,
        "Standardize punctuation inside <d>...</d> to basic written marks (, . ? ! ， 。 ？ ！) and remove decorative tildes, bullets, or emoji.",
      );
    }

    // Uppercase negation words in visual prose
    const visualsOnly = trimmed.replace(/<d>[\s\S]*?<\/d>/gi, "");
    const negationCount = (visualsOnly.match(/\b(?:NEVER|NO|ZERO|DO NOT|DON'T)\b/g) ?? []).length;
    if (negationCount >= 6) {
      push(
        "too_many_negations",
        "warn",
        `画面描述含 ${negationCount} 处全大写否定词（易反向触发）`,
        "Rewrite uppercase negative prohibitions (NEVER, NO, ZERO, DO NOT) into concrete positive visual descriptions.",
      );
    }

    // Empty buzzword check (official SKILL.md & flaqai prompting guide)
    const buzzwordHits = visualsOnly.match(BUZZWORD_RE) ?? [];
    if (buzzwordHits.length >= 3) {
      push(
        "buzzword_bloat",
        "warn",
        `含 ${buzzwordHits.length} 处空泛形容词（如 ${buzzwordHits[0]}），建议改为具体光影/材质词`,
        "Replace generic buzzwords (masterpiece, 8K, best quality, cinematic quality) with concrete lens optics, lighting in Kelvin, surface textures, and observable motion.",
      );
    }

    // Forbidden bare names check
    if (options.forbiddenNames && options.forbiddenNames.length > 0) {
      const leaked = options.forbiddenNames
        .map((name) => name.trim())
        .filter((name) => name.length >= 2 && visualsOnly.includes(name));
      if (leaked.length > 0) {
        push(
          "bare_name_leak",
          "warn",
          `画面描述含裸角色名：${[...new Set(leaked)].join("、")}`,
          `Replace bare character names (${[...new Set(leaked)].join(", ")}) in visual prose with <Subject N> tags and observable appearance details.`,
        );
      }
    }
  } else {
    // Chinese storyboard checks
    if (totalShots === 0) {
      push(
        "cn_no_shots",
        "warn",
        "未检测到 [0-4s] 形式的时间轴镜头标记",
        "Use explicit timeline markers like [0-4s], [4-9s] for every shot.",
      );
    }
    if (!/(?:^|\n)环境声场\s*[:：]/.test(trimmed)) {
      push(
        "cn_missing_soundscape",
        "warn",
        "缺少「环境声场：」收尾行",
        "Add a closing line starting with 环境声场：.",
      );
    }
    if (!/(?:^|\n)背景配乐\s*[:：]/.test(trimmed)) {
      push(
        "cn_missing_music",
        "warn",
        "缺少「背景配乐：」收尾行",
        "Add a closing line starting with 背景配乐：.",
      );
    }
  }

  const status: H3PromptLintResult["status"] = issues.some((i) => i.severity === "error")
    ? "error"
    : issues.length > 0
      ? "warn"
      : "ok";

  return {
    status,
    chars,
    softMin,
    softMax,
    hardMax,
    subPartCount: parsed.subParts.length,
    shotCount: totalShots,
    issues,
  };
}

export function extractContinuityAnchor(promptText: string): string {
  const trimmed = promptText.trim();
  if (!trimmed || !isH3DirectorPrompt(trimmed)) return "";
  const last = splitH3SubParts(trimmed).at(-1) ?? trimmed;
  const subjects = extractDirectorSection(last, "subject_definitions:", "summary:").slice(0, 600);
  const retention = extractDirectorSection(last, "retention_analysis:", "detailed_description:").slice(0, 400);
  const timelineSection =
    extractDirectorSection(last, "detailed_description:", "overall_soundscape:") ||
    extractDirectorSection(last, "integrated_multimodal_description:", "overall_soundscape:") ||
    last;
  const shots = Array.from(timelineSection.matchAll(SHOT_BLOCK_RE));
  const finalShot = shots.at(-1)?.[0]?.trim().slice(0, 450) ?? "";
  return [
    subjects ? `subject_definitions:\n${subjects}` : "",
    retention ? `retention_analysis:\n${retention}` : "",
    finalShot,
  ]
    .filter(Boolean)
    .join("\n\n");
}
