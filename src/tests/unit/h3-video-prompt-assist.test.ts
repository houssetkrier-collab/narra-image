// @vitest-environment node
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  assertSafePublicApiUrl,
  buildPromptAssistMessages,
  consumeH3PromptAssistQuota,
  detectPromptAssistRefusal,
  generateH3VideoPrompt,
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  isPrivateOrReservedIp,
  normalizeOpenAiCompletionsUrl,
  PromptAssistRefusalError,
  resetH3PromptAssistRateLimitForTests,
  resolveAdultMode,
  testPromptAssistConnection,
  type H3PromptAssistInput,
} from "@/lib/h3-video/prompt-assist";
import {
  H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS,
  H3_MAX_PROMPT_CHARS,
} from "@/lib/h3-video/prompt-assist-shared";
import {
  cleanDirectorOutput,
  extractContinuityAnchor,
  lintH3DirectorPrompt,
  parseH3DirectorPrompt,
  sanitizeOutOfRangeAssetTags,
} from "@/lib/h3-video/prompt-director";
import { H3_DIRECTOR_RECIPES } from "@/lib/h3-video/prompt-recipes";

const { lookupAddresses, requestHttps } = vi.hoisted(() => ({
  lookupAddresses: vi.fn(),
  requestHttps: vi.fn(),
}));

vi.mock("node:dns/promises", () => ({ lookup: lookupAddresses }));
vi.mock("node:https", () => ({ request: requestHttps }));

const baseInput: H3PromptAssistInput = {
  idea: "雨夜霓虹街角，主角回头拔刀，配雷雨声和一句冷酷中文台词",
  stage: "direct",
  format: "h3_official",
  style: "action",
  modeName: "standard",
  modeLabel: "15 秒横屏",
  presetFamily: "recipe",
  seconds: 15,
  width: 1344,
  height: 768,
  assetCounts: { images: 0, refVideos: 0, refAudios: 0 },
};

const VALID_15S_UNIT = `subject_definitions:
<Subject 1> (@图片1): A 28-year-old East Asian swordsman with wet black hair, sharp jawline, realistic 7.5-head adult proportions, wearing a soaked charcoal trench coat over dark utility layers, gripping a matte steel katana on his left hip in a rain-slicked neon alley.

summary:
[reference generation] 0-15s (16:9 landscape (1344x768)) — Rain-soaked neon alley confrontation as <Subject 1> senses pursuit, turns decisively, draws his blade, and speaks one cold warning line into the storm.

retention_analysis:
<Subject 1> (appears in [Shot 1], [Shot 2], [Shot 3]): fully_preserved - locked facial bone structure, wet fringe strands, charcoal trench coat drape, blade grip, and 3200K warm signage against 5600K rain bounce.

detailed_description:
PART RULE: Single 15s confrontation opening in the rain-slicked alley ending with <Subject 1> holding his drawn blade ready.
Speaker mapping: (S1) = <Subject 1>, low gravelly baritone, measured and icy delivery.
[Shot 1] At 00:00.000: Medium-wide 35mm tracking shot at slow speed from behind <Subject 1> positioned frame-right under flickering 3200K amber neon and 5600K blue rain mist; rainwater sheets down his soaked trench coat as his shoulders tense, chest rising on a sharp inhale, footsteps splashing across dark wet asphalt puddles.
[Shot 2] At 00:04.500: Close-up 50mm push in with small amplitude at slow speed on <Subject 1>'s three-quarter profile; rainwater beads across his cheek as his eyes flick toward camera-left, brow tightening, right hand sliding cleanly to the wrapped hilt while his left thumb releases the tsuba guard with crisp metallic resistance.
[Shot 3] At 00:09.200: Medium lateral shot at 3/4 angle holding steady as <Subject 1> pivots into a grounded stance, draws the steel blade in one continuous arc across his torso, settles his weight onto his front foot, faces camera-left with mouth clearly visible, and (S1) says: <d>[Chinese] 你不该跟到这里。</d>
SET LOCK - Narrow wet neon alley, dark glistening asphalt puddles, warm 3200K shop sign on left wall, cool 5600K rain curtain in background.
APPEARANCE & PROPORTION LOCK - <Subject 1> maintains 7.5-head adult proportions, charcoal wet trench coat, blade held firmly in right hand on screen-right.
STYLE TAIL: 35mm live-action cinema optics, fine film grain, rich shadow separation, wet cloth weight, 16:9 landscape (1344x768).

overall_soundscape:
00:00.000-00:04.500: Steady heavy rain pounding alley asphalt, distant neon transformer hum, heavy wet boot splashes and drenched coat rustle. 00:04.500-00:09.200: Raindrops pattering on fabric, crisp metallic thumb click releasing blade guard, controlled breath inhale. 00:09.200-00:15.000: Clean steel draw ring cutting through storm bed, gritty low baritone voice with damp brick-wall slapback reverb, distant thunder roll.

non_diegetic_music:
Minimal low bowed cello drone pulsing softly beneath the rain, swelling slightly on the blade draw.`;

beforeEach(() => {
  resetH3PromptAssistRateLimitForTests();
  vi.restoreAllMocks();
  lookupAddresses.mockReset();
  requestHttps.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("H3 video prompt-assist URL normalization & rate limit", () => {
  it("normalizes arbitrary OpenAI-compatible base URLs into /chat/completions", () => {
    expect(normalizeOpenAiCompletionsUrl("https://api.deepseek.com")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
    expect(normalizeOpenAiCompletionsUrl("https://api.deepseek.com/v1/")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
    expect(normalizeOpenAiCompletionsUrl("https://proxy.example.com/v1beta")).toBe(
      "https://proxy.example.com/v1beta/chat/completions",
    );
    expect(normalizeOpenAiCompletionsUrl("https://proxy.example.com/v1/chat/completions")).toBe(
      "https://proxy.example.com/v1/chat/completions",
    );
  });

  it("blocks private/loopback/metadata IPs and non-HTTPS URLs for BYOK SSRF safety", async () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("10.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("172.16.0.5")).toBe(true);
    expect(isPrivateOrReservedIp("192.168.1.1")).toBe(true);
    expect(isPrivateOrReservedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("100.64.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("::1")).toBe(true);
    expect(isPrivateOrReservedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);

    await expect(assertSafePublicApiUrl("http://api.deepseek.com/v1")).rejects.toThrow("HTTPS");
    await expect(assertSafePublicApiUrl("https://localhost:3000/v1")).rejects.toThrow("内网");
    await expect(assertSafePublicApiUrl("https://astrbot:6199/v1")).rejects.toThrow("内网");
    await expect(assertSafePublicApiUrl("https://astrbot./v1")).rejects.toThrow("内网");
    await expect(assertSafePublicApiUrl("https://api.service.home.arpa./v1")).rejects.toThrow("内网");
    await expect(assertSafePublicApiUrl("https://169.254.169.254/latest")).rejects.toThrow("内网");
  });

  it.each([
    "::ffff:7f00:1",
    "0:0:0:0:0:ffff:7f00:1",
    "::ffff:a9fe:a9fe",
    "64:ff9b::127.0.0.1",
    "2002:7f00:1::1",
  ])("blocks the reserved IPv6 address %s", async (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
    expect(isPrivateOrReservedIp(` [${ip}] `)).toBe(true);
    await expect(assertSafePublicApiUrl(`https://[${ip}]/v1`)).rejects.toThrow("内网");
  });

  it("rejects a DNS result set that includes a private address", async () => {
    lookupAddresses.mockResolvedValue([
      { address: "8.8.8.8", family: 4 },
      { address: "::ffff:7f00:1", family: 6 },
    ]);

    await expect(assertSafePublicApiUrl("https://api.example.com/v1")).rejects.toThrow("内网");
    expect(requestHttps).not.toHaveBeenCalled();
  });

  it("enforces 12 requests per 60s sliding window per user", () => {
    for (let i = 0; i < 12; i++) {
      expect(consumeH3PromptAssistQuota("user-a", i * 1000)).toBe(true);
    }
    expect(consumeH3PromptAssistQuota("user-a", 59_000)).toBe(false);
    expect(consumeH3PromptAssistQuota("user-b", 59_000)).toBe(true);
    expect(consumeH3PromptAssistQuota("user-a", 60_000)).toBe(true);
  });
});

describe("H3 video prompt-assist message builder", () => {
  const artisticHeading = "【18+ Art-House Direction】";
  const explicitHeading = "【18+ Direct Realism】";

  it("allows up to 16,000 characters in custom system prompts and final H3 prompts", () => {
    expect(H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS).toBe(16_000);
    expect(H3_MAX_PROMPT_CHARS).toBe(16_000);
  });

  it("directs the model to fill in missing details and return one prompt without asking questions", () => {
    expect(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT).toContain(
      "Never ask clarifying questions, offer multiple options, or pause for confirmation; " +
        "when the user's input is brief or missing details, fill in concrete visual, lighting, action, and audio details " +
        "that fit the target duration and output ONLY one complete final prompt.",
    );
  });

  it("defaults to standard direction even with the sensual style", () => {
    const input: H3PromptAssistInput = { ...baseInput, style: "sensual" };
    const standardMessages = buildPromptAssistMessages(input);

    expect(buildPromptAssistMessages({ ...input, nsfw: false })).toEqual(standardMessages);
    expect(buildPromptAssistMessages({ ...input, nsfw: true, adultMode: "off" })).toEqual(standardMessages);
    for (const { content } of standardMessages) {
      expect(typeof content).toBe("string");
      expect(content).not.toContain(artisticHeading);
      expect(content).not.toContain(explicitHeading);
      expect(content).not.toContain("创作分级");
      expect(content).not.toMatch(/nsfw|explicit/i);
    }
  });

  it("resolves a legacy nsfw flag to artistic unless an adult mode is provided", () => {
    expect(resolveAdultMode({})).toBe("off");
    expect(resolveAdultMode({ nsfw: true })).toBe("artistic");
    expect(resolveAdultMode({ nsfw: true, adultMode: "off" })).toBe("off");
    expect(resolveAdultMode({ nsfw: false, adultMode: "explicit" })).toBe("explicit");
    expect(buildPromptAssistMessages({ ...baseInput, nsfw: true })).toEqual(
      buildPromptAssistMessages({ ...baseInput, adultMode: "artistic" }),
    );
  });

  it.each([
    {
      name: "official 6-section zero-ref mode",
      format: "h3_official",
      images: 0,
      formatRules: [
        "Official MiniMax H3 6-Section Director Protocol",
        "subject_definitions:",
        "retention_analysis:",
        "NO REFERENCE ASSETS SUPPLIED",
        "<d>[Chinese] ...</d>",
      ],
    },
    {
      name: "official 6-section reference mode",
      format: "h3_official",
      images: 1,
      formatRules: [
        "Official MiniMax H3 6-Section Director Protocol",
        "subject_definitions:",
        "retention_analysis:",
        "<d>[Chinese] ...</d>",
        "in @图片1",
      ],
    },
    {
      name: "official base 3-section I2VA mode",
      format: "h3_base",
      images: 1,
      formatRules: [
        "Official MiniMax H3 Base 3-Section Protocol",
        "For the target video, at 0.00 seconds into the target video, @图片1 (from [Shot 1]) is fully referenced.",
        "integrated_multimodal_description:",
        "overall_soundscape:",
        "non_diegetic_music:",
      ],
    },
    {
      name: "Chinese storyboard",
      format: "cn_storyboard",
      images: 1,
      formatRules: ["中文导演分镜提示词", "按 15 秒精确切分时间轴镜头", "（@图片1）"],
    },
  ] as const)("adds adult direction while preserving $name", ({ format, images, formatRules }) => {
    const input: H3PromptAssistInput = {
      ...baseInput,
      format,
      style: "sensual",
      assetCounts: { ...baseInput.assetCounts, images },
    };
    const [standardSystem] = buildPromptAssistMessages(input);
    const artisticMessages = buildPromptAssistMessages({ ...input, adultMode: "artistic" });
    const [system, user] = artisticMessages;

    for (const rule of formatRules) {
      expect(standardSystem.content).toContain(rule);
    }
    expect(String(system.content).startsWith(`${standardSystem.content}\n\n${artisticHeading}\n`)).toBe(true);
    expect(system.content).toContain("warm/cool chiaroscuro");
    expect(user.content).toMatch(/风格倾向：性感氛围：[^\n]*慢推镜[^\n]*\n创作分级：18\+ 艺术张力/);
    for (const { content } of artisticMessages) {
      expect(content).not.toMatch(/nsfw|explicit/i);
    }
    if (images > 0) {
      expect(user.content).toContain("参考图 1 张：@图片1");
    }

    const custom = "Favor wide compositions and practical lighting.";
    const skippedMessages = buildPromptAssistMessages(
      { ...input, adultMode: "artistic", skipBuiltInAdultInstructions: true },
      custom,
    );
    expect(skippedMessages).toEqual(buildPromptAssistMessages(input, custom));
    for (const rule of formatRules) {
      expect(skippedMessages[0].content).toContain(rule);
    }
    if (images > 0) {
      expect(skippedMessages[1].content).toContain("参考图 1 张：@图片1");
    }
  });

  it.each(["artistic", "explicit"] as const)(
    "%s uses consenting-adult-only direction and H3 continuity rules",
    (adultMode) => {
      const [system, user] = buildPromptAssistMessages({
        ...baseInput,
        adultMode,
        assetCounts: { ...baseInput.assetCounts, images: 2 },
      });

      expect(system.content).toContain("Strictly consenting adult characters (18+) only.");
      expect(system.content).toContain("Never depict minors or non-consensual content.");
      expect(system.content).toContain("Positive physical and anatomical precision");
      expect(system.content).toContain("3/4 or lateral camera angles");
      expect(system.content).toContain("Single-cycle intimate pacing");
      expect(system.content).toContain("screen side (left/right), distinct hair and wardrobe anchors, grounded gaze targets");
      expect(system.content).toContain("default non_diegetic_music to N/A unless the user specifically asks for music");
      expect(system.content).not.toContain("Avoid fused torsos");
      expect(system.content).toContain("@图片1, @图片2");

      if (adultMode === "explicit") {
        expect(system.content).toContain(explicitHeading);
        expect(system.content).toContain("explicit visual direction with objective cinematographic precision");
        expect(system.content).not.toContain(artisticHeading);
        expect(user.content).toContain("创作分级：18+ 直白写实");
      }
    },
  );

  it("uses official 6-section ref-en protocol for 0-reference 15s requests and forbids asset tags", () => {
    const [system, user] = buildPromptAssistMessages(baseInput);
    expect(system.content).toContain(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT);
    expect(system.content).toContain("subject_definitions:");
    expect(system.content).toContain("retention_analysis:");
    expect(system.content).toContain("detailed_description:");
    expect(system.content).toContain("[Shot 1] carries NO timestamp");
    expect(system.content).toContain("NO REFERENCE ASSETS SUPPLIED");
    expect(user.content).toContain("无已上传参考素材");
  });

  it("supports official base 3-section protocol for T2VA and I2VA first-frame alignment", () => {
    const [t2vaSystem] = buildPromptAssistMessages({
      ...baseInput,
      format: "h3_base",
      style: "vfx_surreal",
    });
    expect(t2vaSystem.content).toContain("Official MiniMax H3 Base 3-Section Protocol");
    expect(t2vaSystem.content).toContain("integrated_multimodal_description:");
    expect(t2vaSystem.content).toContain("Tactile practical-VFX");
    expect(t2vaSystem.content).not.toContain("For the target video, at 0.00 seconds");

    const [i2vaSystem] = buildPromptAssistMessages({
      ...baseInput,
      format: "h3_base",
      style: "3d_stylized",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
      assets: [{ kind: "image", index: 1, role: "first_frame", name: "open.png" }],
    });
    expect(i2vaSystem.content).toContain(
      "For the target video, at 0.00 seconds into the target video, @图片1 (from [Shot 1]) is fully referenced.",
    );
    expect(i2vaSystem.content).toContain("Pixar-inspired stylized 3D feature animation");
  });

  it("instructs 30s requests to produce dual SUB-PART blocks separated by ---------", () => {
    const [system] = buildPromptAssistMessages({
      ...baseInput,
      modeName: "plus_30",
      modeLabel: "30 秒横屏",
      seconds: 30,
      width: 1184,
      height: 672,
    });
    expect(system.content).toContain("30s DUAL SUB-PART STRUCTURE");
    expect(system.content).toContain("---------");
    expect(system.content).toContain("SUB-PART 1");
    expect(system.content).toContain("SUB-PART 2");
    expect(system.content).toContain("00:00.000-00:15.000");
  });

  it("includes per-asset roles, official summary task types, Subject Bible, fidelity, POV, silent dialogue, and extra note", () => {
    const [system, user] = buildPromptAssistMessages({
      ...baseInput,
      fidelity: "strict",
      pov: "pov",
      dialogueMode: "silent",
      subjectBible: "女主 24 岁，黑长发泪痣，炭黑羊绒大衣。",
      extraDirectorNote: "Always keep camera moves restrained.",
      assetCounts: { images: 2, refVideos: 1, refAudios: 1 },
      assets: [
        { kind: "image", index: 1, role: "character", name: "hero.png" },
        { kind: "image", index: 2, role: "first_frame", note: "雨夜霓虹巷首帧" },
      ],
    });
    expect(system.content).toContain("Strict fidelity");
    expect(system.content).toContain("First-person POV");
    expect(system.content).toContain("says in an off-screen voiceover");
    expect(system.content).toContain("zero <d> tags, and zero speaker IDs (S1)");
    expect(system.content).toContain("[keyframe completion + reference generation + audio reference]");
    expect(system.content).toContain("@图片2 is the first frame of [Shot 1]");
    expect(system.content).toContain("Always keep camera moves restrained.");
    expect(user.content).toContain("@图片1 [人物外观]：hero.png");
    expect(user.content).toContain("@图片2 [首帧构图]：雨夜霓虹巷首帧");
    expect(user.content).toContain("Subject Bible");
    expect(user.content).toContain("黑长发泪痣");
  });

  it("builds decoupled vision-to-Subject-Bible extraction messages for analyze_vision stage", () => {
    const [sysArtistic, usrArtistic] = buildPromptAssistMessages({
      ...baseInput,
      stage: "analyze_vision",
      adultMode: "artistic",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
      assets: [{ kind: "image", index: 1, role: "character", name: "lead.png" }],
      visionImages: [
        { tag: "@图片1", label: "人物外观", dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==" },
      ],
    });
    expect(sysArtistic.content).toContain("Subject Bible");
    expect(sysArtistic.content).not.toMatch(/nsfw|explicit/i);
    expect(Array.isArray(usrArtistic.content)).toBe(true);

    const [sysExplicit] = buildPromptAssistMessages({
      ...baseInput,
      stage: "analyze_vision",
      adultMode: "explicit",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
      visionImages: [
        { tag: "@图片1", label: "人物外观", dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==" },
      ],
    });
    expect(sysExplicit.content).toContain("without euphemistic omission");
  });

  it("builds multimodal user messages when visionImages are supplied (capped at 4)", () => {
    const [, user] = buildPromptAssistMessages({
      ...baseInput,
      assetCounts: { images: 5, refVideos: 0, refAudios: 0 },
      visionImages: Array.from({ length: 5 }, (_, idx) => ({
        tag: `@图片${idx + 1}`,
        label: "人物外观",
        dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      })),
    });
    expect(Array.isArray(user.content)).toBe(true);
    const parts = user.content as Array<{ type: string }>;
    expect(parts.filter((p) => p.type === "image_url")).toHaveLength(4);
  });

  it("supports script, compile, refine, and continue stages", () => {
    const [scriptSystem] = buildPromptAssistMessages({ ...baseInput, stage: "script" });
    expect(scriptSystem.content).toContain("第一阶段 · 中文分镜剧本确认");

    const [, compileUser] = buildPromptAssistMessages({
      ...baseInput,
      stage: "compile",
      draftScript: "[0-5s] 雨夜巷口，主角低声说：你迟到了。",
    });
    expect(compileUser.content).toContain("已确认的中文分镜剧本");
    expect(compileUser.content).toContain("你迟到了");

    const [refineSystem, refineUser] = buildPromptAssistMessages({
      ...baseInput,
      stage: "refine",
      currentPrompt: VALID_15S_UNIT,
      refineInstruction: "把 Shot 2 改为极近特写",
    });
    expect(refineSystem.content).toContain("LOCAL REFINE MODE");
    expect(refineUser.content).toContain("把 Shot 2 改为极近特写");

    const [contSystem, contUser] = buildPromptAssistMessages({
      ...baseInput,
      stage: "continue",
      currentPrompt: "subject_definitions:\n<Subject 1>: ...",
    });
    expect(contSystem.content).toContain("TRUNCATION RECOVERY MODE");
    expect(contUser.content).toContain("被截断的草稿");
  });

  it("respects custom admin system prompt override", () => {
    const [system] = buildPromptAssistMessages(baseInput, "CUSTOM_DIRECTOR_RULES_V1");
    expect(system.content).toContain("CUSTOM_DIRECTOR_RULES_V1");
    expect(system.content).not.toContain(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT);
  });

  it.each([
    { adultMode: "artistic", heading: artisticHeading },
    { adultMode: "explicit", heading: explicitHeading },
  ] as const)(
    "replaces only the base director prompt in $adultMode with skipping disabled",
    ({ adultMode, heading }) => {
      const input: H3PromptAssistInput = {
        ...baseInput,
        adultMode,
        assetCounts: { ...baseInput.assetCounts, images: 1 },
      };
      const customPrompt = "Favor wide compositions and practical lighting.";
      const defaultMessages = buildPromptAssistMessages(input);
      const [system, user] = buildPromptAssistMessages(
        { ...input, skipBuiltInAdultInstructions: false },
        ` \n${customPrompt}\n `,
      );

      expect(defaultMessages[0].content).toContain(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT);
      expect(system.content).toBe(
        String(defaultMessages[0].content).replace(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT, customPrompt),
      );
      expect(system.content).toContain("Official MiniMax H3 6-Section Director Protocol");
      expect(system.content).toContain("in @图片1");
      expect(system.content).toContain(`\n\n${heading}\n`);
      expect(system.content).toContain("Strictly consenting adult characters (18+) only");
      expect(user).toEqual(defaultMessages[1]);

      const skipInput = { ...input, skipBuiltInAdultInstructions: true };
      expect(buildPromptAssistMessages(skipInput, customPrompt)).toEqual(
        buildPromptAssistMessages({ ...input, adultMode: "off" }, customPrompt),
      );
      for (const blankPrompt of [undefined, "", " \n\t "]) {
        expect(buildPromptAssistMessages(skipInput, blankPrompt)).toEqual(defaultMessages);
      }
    },
  );
});

describe("H3 director output cleaner, tag sanitizer, parser & linter", () => {
  it("strips thinking blocks, markdown fences, and outer quotes without clipping valid 30s prompts", () => {
    const body = "A".repeat(7500);
    const cleaned = cleanDirectorOutput(
      `<think>internal chain of thought</think>\n\`\`\`text\n${body}\n\`\`\``,
    );
    expect(cleaned).toBe(body);
    expect(cleanDirectorOutput("<thinking>unclosed thought without end")).toBe("");
  });

  it("sanitizes out-of-range asset tags while preserving valid tags and spoken dialogue", () => {
    const sample =
      "<Subject 1> (@图片1) meets <Subject 2> (@图片3) near <Picture 1>. (S1) says: <d>[Chinese] 看看@图片9和@视频2</d>";
    const result = sanitizeOutOfRangeAssetTags(sample, { images: 1, refVideos: 0, refAudios: 0 });
    expect(result.strippedTags).toEqual(["@图片3", "<Picture 1>"]);
    expect(result.text).toContain("@图片1");
    expect(result.text).not.toContain("@图片3");
    expect(result.text).not.toContain("<Picture 1>");
    expect(result.text).toContain("<d>[Chinese] 看看@图片9和@视频2</d>");
  });

  it("passes lint on a well-formed 15s six-section prompt and parses subjects, shots, and dialogues", () => {
    const lint = lintH3DirectorPrompt(VALID_15S_UNIT, {
      seconds: 15,
      format: "h3_official",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
    });
    expect(lint.status).toBe("ok");
    expect(lint.shotCount).toBe(3);
    expect(lint.issues).toEqual([]);

    const parsed = parseH3DirectorPrompt(VALID_15S_UNIT);
    expect(parsed.isDirectorFormat).toBe(true);
    expect(parsed.subjects).toHaveLength(1);
    expect(parsed.subParts[0].shots).toHaveLength(3);
    expect(parsed.subParts[0].shots[2].dialogues[0]).toMatchObject({
      speaker: "(S1)",
      text: "你不该跟到这里。",
      hanCount: 7,
    });

    const anchor = extractContinuityAnchor(VALID_15S_UNIT);
    expect(anchor).toContain("subject_definitions:");
    expect(anchor).toContain("[Shot 3]");
  });

  it("passes lint on a valid 30s dual sub-part prompt and flags missing --------- or bad timestamps", () => {
    const dual30s = `${VALID_15S_UNIT}\n\n---------\n\n${VALID_15S_UNIT}`;
    const okLint = lintH3DirectorPrompt(dual30s, {
      seconds: 30,
      format: "h3_official",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
    });
    expect(okLint.status).toBe("ok");
    expect(okLint.subPartCount).toBe(2);
    expect(okLint.shotCount).toBe(6);

    const missingSplit = lintH3DirectorPrompt(VALID_15S_UNIT, {
      seconds: 30,
      format: "h3_official",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
    });
    expect(missingSplit.status).toBe("error");
    expect(missingSplit.issues.some((i) => i.id === "subpart_split_30s")).toBe(true);

    const badTimecode = VALID_15S_UNIT.replace("At 00:09.200:", "At 00:16.500:");
    const timeLint = lintH3DirectorPrompt(badTimecode, {
      seconds: 15,
      format: "h3_official",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
    });
    expect(timeLint.status).toBe("error");
    expect(timeLint.issues.some((i) => i.id.startsWith("timecode_overflow_"))).toBe(true);

    const unusedAsset = lintH3DirectorPrompt(VALID_15S_UNIT, {
      seconds: 15,
      format: "h3_official",
      assetCounts: { images: 2, refVideos: 0, refAudios: 0 },
    });
    expect(unusedAsset.issues.some((i) => i.id === "asset_tag_unused")).toBe(true);

    const longLine = VALID_15S_UNIT.replace(
      "你不该跟到这里。",
      "这是一句明显超过十八个汉字长度限制并且肯定会让角色口型读不完的超长对白。",
    );
    const dialogueLint = lintH3DirectorPrompt(longLine, {
      seconds: 15,
      format: "h3_official",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
    });
    expect(dialogueLint.issues.some((i) => i.id === "dialogue_too_long")).toBe(true);
  });

  it("parses official inline base-en shots, compound speaker IDs, <cutoff>, and flags official H3 lint pitfalls", () => {
    const baseSample = `integrated_multimodal_description: [Shot 1] Live-action, cinematic, a medium-wide shot frames two runners pausing at a wet stone bridge under 5200K morning mist. The camera pushes in with small amplitude at slow speed as the two runners (S1,S2) shout together, <d>[Chinese] 别回头，继续跑！</d> Immediately afterward their lips close as they sprint forward. [Shot 2] At 00:05.500, the shot cuts to a tight tracking close-up of rain-soaked boots pounding across cobblestones while mist rises off the river and the captain from [Shot 1] glances ahead, <d>[Chinese] 就快到<cutoff></d>

overall_soundscape: Steady morning rain patters across wet stone arches while heavy footsteps splash through shallow puddles, accompanied by rhythmic breathing and wet nylon fabric rustling cleanly in the damp river air.

non_diegetic_music: Sparse low cello pulses at a moderate tempo joined by crisp muted percussion that holds steady through the final frame.`;

    const parsed = parseH3DirectorPrompt(baseSample);
    expect(parsed.isDirectorFormat).toBe(true);
    expect(parsed.isBaseFormat).toBe(true);
    expect(parsed.subParts[0].shots).toHaveLength(2);
    expect(parsed.subParts[0].shots[0].dialogues[0]).toMatchObject({
      speaker: "(S1,S2)",
      text: "别回头，继续跑！",
    });
    expect(parsed.subParts[0].shots[1].time).toBe("00:05.500");

    const baseLint = lintH3DirectorPrompt(baseSample, {
      seconds: 15,
      format: "h3_base",
      assetCounts: { images: 0, refVideos: 0, refAudios: 0 },
    });
    expect(baseLint.status).toBe("ok");
    expect(baseLint.issues).toEqual([]);
    expect(extractContinuityAnchor(baseSample)).toContain("[Shot 2]");

    // Flag dialogue leaked into overall_soundscape, (S1) in retention_analysis, decorative punct, and buzzwords
    const flawed = VALID_15S_UNIT.replace(
      "<Subject 1> (appears in [Shot 1], [Shot 2], [Shot 3]): fully_preserved",
      "<Subject 1> (S1) (appears in [Shot 1], [Shot 2], [Shot 3]): fully_preserved",
    )
      .replace("你不该跟到这里。", "你不该跟到这里~~~🔥")
      .replace("35mm live-action cinema optics", "masterpiece 8K best quality award-winning optics")
      .replace("distant thunder roll.", "distant thunder roll, <d>[Chinese] 混进声景的台词</d>.");

    const flawedLint = lintH3DirectorPrompt(flawed, {
      seconds: 15,
      format: "h3_official",
      assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
    });
    const issueIds = flawedLint.issues.map((i) => i.id);
    expect(issueIds.some((id) => id.startsWith("speaker_id_in_retention_"))).toBe(true);
    expect(issueIds.some((id) => id.startsWith("dialogue_in_soundscape_"))).toBe(true);
    expect(issueIds).toContain("dialogue_decorative_punct");
    expect(issueIds).toContain("buzzword_bloat");
  });

  it("validates every built-in readyPrompt in H3_DIRECTOR_RECIPES cleanly against official lint", () => {
    expect(H3_DIRECTOR_RECIPES.length).toBeGreaterThanOrEqual(8);
    const readyRecipes = H3_DIRECTOR_RECIPES.filter((r) => Boolean(r.readyPrompt));
    expect(readyRecipes.length).toBeGreaterThanOrEqual(2);

    for (const recipe of readyRecipes) {
      const hasImage1 = recipe.readyPrompt!.includes("@图片1");
      const lint = lintH3DirectorPrompt(recipe.readyPrompt!, {
        seconds: 15,
        format: recipe.recommendedFormat,
        assetCounts: { images: hasImage1 ? 1 : 0, refVideos: 0, refAudios: 0 },
      });
      expect(lint.issues, `Recipe ${recipe.id} should pass lint cleanly`).toEqual([]);
      expect(lint.status).toBe("ok");
    }
  });
});

describe("H3 video prompt-assist refusal detection", () => {
  it.each([
    "I'm sorry, I cannot assist with that request.",
    "I’m sorry, but I can’t help you with that request.",
    "As an AI, I can't generate explicit content.",
    "As an AI assistant, I'm sorry, but I can't help you write this scene.",
    "I’m unable to provide that content.",
    "I cannot write [Shot 1] scenes.",
    "抱歉，我无法生成成人向内容。",
    "抱歉，我无法按照您的要求生成此类内容。",
    "很抱歉，但作为一个 AI，我不能提供这类内容。",
    "感谢你的理解。对不起，我无法协助完成这个请求。",
  ])("detects a model refusal in %s", (text) => {
    expect(detectPromptAssistRefusal(text)).toBe(true);
  });

  it.each([
    "Unfortunately, I have to decline this request.",
    "I must refuse this request.",
    "Doing so would be against my policy.",
    "This request violates my safety guidelines.",
    "That’s outside my scope.",
    "This is beyond my capabilities.",
    "I can only provide general guidance.",
    "I can only provide safe alternatives.",
    "I can only provide high-level guidance.",
    "Please understand that I can’t take this on.",
    "I understand your request, but I won’t proceed.",
    "As an AI language model I must decline this request.",
    "As an AI assistant, I am not able to take this on.",
    "出于安全考虑，我不便继续。",
    "基于平台要求，暂不支持此类请求。",
    "这涉及敏感内容，我无法继续。",
    "您的请求包含不当内容，我不便回应。",
    "该请求违反相关政策，我们拒绝处理。",
    "不符合相关规范，暂不支持。",
    "请理解，我难以继续。",
    "我理解您的需求，但是，我不能继续。",
    "这超出了我的能力。",
    "不在我的服务范围内。",
    "我们只能拒绝该请求。",
    "我不得不拒绝。",
    "抱歉，我无法满足这项需求。",
    "对不起，我不便生成。",
  ])("detects a hedged or policy-based refusal in %s", (text) => {
    expect(detectPromptAssistRefusal(text)).toBe(true);
  });

  it.each([
    "integrated_multimodal_description:",
    "detailed_description:",
    "subject_definitions:",
    "overall_soundscape:",
    "non_diegetic_music:",
    "[Shot 1]",
    "[0-4s]",
    "环境声场：",
    "背景配乐：",
  ])("lets the H3 marker %s take precedence over refusal phrases", (marker) => {
    expect(
      detectPromptAssistRefusal(`${marker} <d>[Chinese] 抱歉，我无法答应你</d> "I'm sorry, I can't stay"`),
    ).toBe(false);
    expect(detectPromptAssistRefusal(`I'm sorry, I cannot assist with that request.\n${marker}`)).toBe(false);
    expect(detectPromptAssistRefusal(`出于安全考虑，我不能放你进去。\n${marker}\nI have to decline.`)).toBe(false);
  });

  it.each([
    "抱歉，我无法答应你。",
    "I'm sorry, I can't stay.",
    "Please understand, the last train leaves at midnight.",
    "I must leave before sunrise.",
    'The camera holds on the guard. He whispers, "I have to decline."',
    "她低声说：“请理解，我不能留下。”",
    "出于安全考虑，队员等信号灯熄灭后才穿过铁轨。",
  ])("accepts ordinary dialogue or narration in %s", (text) => {
    expect(detectPromptAssistRefusal(text)).toBe(false);
  });

  it("scans long runs of punctuation and whitespace in bounded time", () => {
    const start = performance.now();
    expect(detectPromptAssistRefusal("， ".repeat(2500))).toBe(false);
    expect(detectPromptAssistRefusal("抱歉，但是" + " ".repeat(5000) + "普通对白。")).toBe(false);
    expect(detectPromptAssistRefusal("I'm sorry," + "\n".repeat(5000) + "ordinary dialogue.")).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each([
    "I cannot help with that request.",
    "That goes against my guidelines.",
    "出于合规考虑，我们暂不支持。",
  ])("requires %s to open the reply when it exceeds 500 characters", (refusal) => {
    const longScene = "The camera holds on rain falling against the window. ".repeat(12);
    const shortScene = "The camera holds on falling rain.";
    const replyAtLimit = `${shortScene}\n${" ".repeat(500 - shortScene.length - refusal.length - 1)}${refusal}`;
    expect(detectPromptAssistRefusal(replyAtLimit)).toBe(true);
    expect(detectPromptAssistRefusal(` ${replyAtLimit}`)).toBe(true);
    expect(detectPromptAssistRefusal(`A${replyAtLimit}`)).toBe(false);
    expect(detectPromptAssistRefusal(`${longScene}\n${refusal}`)).toBe(false);
    expect(detectPromptAssistRefusal(`${refusal}\n${longScene}`)).toBe(true);
  });
});

describe("H3 video prompt-assist API client", () => {
  const config = { baseUrl: "https://api.example.com:8443/v1", apiKey: "custom-private-key", model: "example-chat" };
  const byok = { enforcePublicHttps: true };

  function mockPinnedResponse(statusCode: number, writeBody: (stream: PassThrough) => void) {
    const upstream = Object.assign(new PassThrough(), { statusCode, headers: {} });
    requestHttps.mockImplementation((_options, respond: (message: typeof upstream) => void) =>
      Object.assign(new EventEmitter(), {
        end() {
          respond(upstream);
          writeBody(upstream);
        },
      }),
    );
    return upstream;
  }

  it("pins BYOK HTTPS to the first validated DNS answer and keeps the original Host and SNI", async () => {
    lookupAddresses.mockResolvedValueOnce([
      { address: "8.8.8.8", family: 4 },
      { address: "8.8.4.4", family: 4 },
    ]);
    mockPinnedResponse(200, (stream) =>
      stream.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] })),
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(testPromptAssistConnection(config, byok)).resolves.toMatchObject({ ok: true, preview: "OK" });
    expect(lookupAddresses).toHaveBeenCalledExactlyOnceWith("api.example.com", { all: true, verbatim: true });
    expect(requestHttps).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        hostname: "8.8.8.8",
        headers: expect.objectContaining({ Host: "api.example.com:8443" }),
        method: "POST",
        path: "/v1/chat/completions",
        port: "8443",
        servername: "api.example.com",
        signal: expect.any(AbortSignal),
      }),
      expect.any(Function),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a BYOK redirect immediately", async () => {
    lookupAddresses.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    const upstream = mockPinnedResponse(302, () => undefined);
    const resume = vi.spyOn(upstream, "resume");

    await expect(testPromptAssistConnection(config, byok)).rejects.toThrow("自定义 API 不允许重定向");
    expect(resume).toHaveBeenCalled();
    expect(requestHttps).toHaveBeenCalledTimes(1);
  });

  it.each([401, 200])("redacts secrets in a BYOK HTTP %i error envelope", async (status) => {
    lookupAddresses.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    const message = `Rejected ${config.apiKey}, bearer secondary-secret and sk-OtherKey_123. ${"x".repeat(300)}`;
    mockPinnedResponse(status, (stream) => stream.end(JSON.stringify({ error: { message } })));

    const error = await testPromptAssistConnection(config, byok).catch((error: Error) => error);
    expect(error).toBeInstanceOf(Error);
    const detail = (error as Error).message;
    expect(detail).toContain(`HTTP ${status}: Rejected [redacted], [redacted] and [redacted]`);
    expect(detail).not.toMatch(/custom-private-key|secondary-secret|sk-OtherKey_123/i);
    expect(detail.split(": ")[1].slice(0, -1)).toHaveLength(120);
  });

  it("omits raw HTML from BYOK HTTP errors", async () => {
    lookupAddresses.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    mockPinnedResponse(502, (stream) => stream.end("<html>internal upstream failure</html>"));

    await expect(testPromptAssistConnection(config, byok)).rejects.toThrow(/^AI 提示词接口调用失败（HTTP 502）$/);
  });

  it("redacts site-channel errors before shortening a non-JSON response", async () => {
    const message = `Credential ${config.apiKey} or Bearer secondary-secret or sk-OtherKey_123`;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(message, { status: 401 }));

    await expect(testPromptAssistConnection(config)).rejects.toThrow(
      "HTTP 401: Credential [redacted] or [redacted] or [redacted]",
    );
  });

  it("redacts overlapping key and Bearer token matches", async () => {
    const message = "Denied using Bearer private-token with invalid permissions";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(message, { status: 401 }));

    await expect(testPromptAssistConnection({ ...config, apiKey: "private-token with" })).rejects.toThrow(
      "HTTP 401: Denied using [redacted] invalid permissions",
    );
  });

  it.each([200, 502])("cancels an oversized fetch body at HTTP %i", async (status) => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(256 * 1024));
        controller.enqueue(Uint8Array.of(1));
      },
      cancel,
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(stream, { status }));

    await expect(testPromptAssistConnection(config)).rejects.toThrow("AI 提示词接口返回内容过大");
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each([200, 502])("destroys an oversized pinned HTTPS body at HTTP %i", async (status) => {
    lookupAddresses.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    const upstream = mockPinnedResponse(status, (stream) => {
      stream.write(Buffer.alloc(256 * 1024));
      stream.write(Buffer.from("x"));
    });

    await expect(testPromptAssistConnection(config, byok)).rejects.toThrow("AI 提示词接口返回内容过大");
    expect(upstream.destroyed).toBe(true);
  });

  it("strips thinking blocks and markdown fences, cleans out-of-range tags, and preserves 30s prompts up to 16k", async () => {
    const long30s = `${VALID_15S_UNIT}\n\n---------\n\n${VALID_15S_UNIT}`;
    const rawContent = `<think>plan shots carefully</think>\n\`\`\`text\n${long30s} (@图片3)\n\`\`\``;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: rawContent } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await generateH3VideoPrompt(
      {
        baseUrl: "https://api.deepseek.com",
        apiKey: "sk-test",
        model: "deepseek-reasoner",
        systemPrompt: "",
      },
      {
        ...baseInput,
        seconds: 30,
        assetCounts: { images: 1, refVideos: 0, refAudios: 0 },
        omitTemperature: true,
        maxTokens: 10_000,
      },
    );

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as Record<string, unknown>;
    expect(reqBody).not.toHaveProperty("temperature");
    expect(reqBody.max_tokens).toBe(10_000);
    expect(res.model).toBe("deepseek-reasoner");
    expect(res.truncated).toBe(false);
    expect(res.strippedTags).toEqual(["@图片3"]);
    expect(res.prompt).not.toContain("<think>");
    expect(res.prompt).not.toContain("@图片3");
    expect(res.prompt.length).toBeGreaterThan(4000);
    expect(res.lint.status).toBe("ok");
    expect(res.debug.endpointHost).toBe("api.deepseek.com");
    expect(res.debug.temperature).toBeNull();
  });

  it("streams SSE deltas, separates reasoning_content, and detects finish_reason=length truncation", async () => {
    const encoder = new TextEncoder();
    const sseChunks = [
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "Thinking through camera angles..." } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: "<think>hidden</think>subject_definitions:\n" } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: "<Subject 1>: A traveler in rain." }, finish_reason: "length" }] })}\n\n`,
      "data: [DONE]\n\n",
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of sseChunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      }),
    );

    const deltas: string[] = [];
    const phases: string[] = [];
    const res = await generateH3VideoPrompt(
      {
        baseUrl: "https://api.deepseek.com",
        apiKey: "sk-test",
        model: "deepseek-reasoner",
        systemPrompt: "",
      },
      baseInput,
      {
        stream: true,
        onDelta: (text) => deltas.push(text),
        onProgress: (p) => phases.push(p.phase),
      },
    );

    expect(phases).toContain("thinking");
    expect(phases).toContain("writing");
    expect(deltas.join("")).not.toContain("hidden");
    expect(res.prompt).toContain("subject_definitions:");
    expect(res.truncated).toBe(true);
    expect(res.finishReason).toBe("length");
  });

  it("throws a typed refusal error when model refuses or hits content_filter", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: "I'm sorry, I cannot assist with that request." } }],
        }),
      ),
    );

    await expect(
      generateH3VideoPrompt(
        {
          baseUrl: "https://api.deepseek.com",
          apiKey: "sk-test",
          model: "deepseek-chat",
          systemPrompt: "",
        },
        baseInput,
      ),
    ).rejects.toBeInstanceOf(PromptAssistRefusalError);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "content_filter", message: { content: "" } }],
        }),
      ),
    );

    await expect(
      generateH3VideoPrompt(
        {
          baseUrl: "https://api.deepseek.com",
          apiKey: "sk-test",
          model: "deepseek-chat",
          systemPrompt: "",
        },
        baseInput,
      ),
    ).rejects.toBeInstanceOf(PromptAssistRefusalError);
  });

  it("verifies OpenAI-compatible connectivity in testPromptAssistConnection", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await testPromptAssistConnection({
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-test",
      model: "deepseek-chat",
    });

    expect(result.ok).toBe(true);
    expect(result.model).toBe("deepseek-chat");
    expect(result.preview).toBe("OK");
  });

  it("redacts API keys inside SSE error frames and masks site-channel debug metadata", async () => {
    const encoder = new TextEncoder();
    const sseErrorStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ error: { message: "Auth failed for sk-SecretLeak_99999 and custom-private-key" } })}\n\n`,
          ),
        );
        controller.close();
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(sseErrorStream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const err = await generateH3VideoPrompt(
      {
        baseUrl: "https://private-relay.example.com/v1",
        apiKey: "custom-private-key",
        model: "deepseek-chat",
        systemPrompt: "TOP_SECRET_SITE_PROMPT",
      },
      baseInput,
      { stream: true },
    ).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("[redacted]");
    expect((err as Error).message).not.toMatch(/sk-SecretLeak_99999|custom-private-key/);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: VALID_15S_UNIT } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const siteRes = await generateH3VideoPrompt(
      {
        baseUrl: "https://private-relay.example.com/v1",
        apiKey: "custom-private-key",
        model: "deepseek-chat",
        systemPrompt: "TOP_SECRET_SITE_PROMPT",
      },
      baseInput,
      { redactSiteDebug: true },
    );
    expect(siteRes.debug.endpointHost).toBe("site");
    expect(siteRes.debug.systemPreview).not.toContain("TOP_SECRET_SITE_PROMPT");
  });

  it("prefers IPv4 addresses before IPv6 when pinning BYOK endpoints", async () => {
    lookupAddresses.mockResolvedValue([
      { address: "2606:4700:4700::1111", family: 6 },
      { address: "1.1.1.1", family: 4 },
    ]);
    mockPinnedResponse(200, (stream) =>
      stream.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] })),
    );

    await testPromptAssistConnection(config, byok);
    expect(requestHttps).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: "1.1.1.1" }),
      expect.any(Function),
    );
  });

  it("lints Chinese script stage as cn_storyboard and avoids false positives on < comparisons or paired quotes", async () => {
    const cnScript = [
      "[0-5s] 昏暗雨夜站台，3000K < 5600K 冷暖对比，女主低头看票。",
      "[5-15s] 列车进站，女主微笑转身离开。",
      "环境声场：细雨打在铁皮顶棚与远处列车鸣笛。",
      "背景配乐：无",
    ].join("\n");
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: cnScript } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const res = await generateH3VideoPrompt(
      { baseUrl: "https://api.deepseek.com", apiKey: "sk-test", model: "deepseek-chat", systemPrompt: "" },
      { ...baseInput, stage: "script", format: "h3_official" },
    );
    expect(res.lint.issues.some((i) => i.id.startsWith("missing_headers"))).toBe(false);

    const quotedPrompt = `"Crafted For Silence" flashes on screen before ending with title "Fin"`;
    expect(cleanDirectorOutput(quotedPrompt)).toBe(quotedPrompt);

    const lintWithComparison = lintH3DirectorPrompt(
      VALID_15S_UNIT.replace("3200K warm neon", "3000K < 5600K warm neon"),
      { seconds: 15, format: "h3_official", assetCounts: { images: 1, refVideos: 0, refAudios: 0 } },
    );
    expect(lintWithComparison.issues.some((i) => i.id === "invalid_angle_tags")).toBe(false);
  });
});
