// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  assertSafePublicApiUrl,
  buildPromptAssistMessages,
  consumeH3PromptAssistQuota,
  generateH3VideoPrompt,
  H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT,
  isPrivateOrReservedIp,
  normalizeOpenAiCompletionsUrl,
  resetH3PromptAssistRateLimitForTests,
  testPromptAssistConnection,
  type H3PromptAssistInput,
} from "@/lib/h3-video/prompt-assist";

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

beforeEach(() => {
  resetH3PromptAssistRateLimitForTests();
  vi.restoreAllMocks();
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
    expect(isPrivateOrReservedIp("::1")).toBe(true);
    expect(isPrivateOrReservedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);

    await expect(assertSafePublicApiUrl("http://api.deepseek.com/v1")).rejects.toThrow("HTTPS");
    await expect(assertSafePublicApiUrl("https://localhost:3000/v1")).rejects.toThrow("内网");
    await expect(assertSafePublicApiUrl("https://astrbot:6199/v1")).rejects.toThrow("内网");
    await expect(assertSafePublicApiUrl("https://169.254.169.254/latest")).rejects.toThrow("内网");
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
  const adultModeHeading = "【18+ Adult / NSFW Creative Mode】";

  it("defaults to standard direction even with the sensual style", () => {
    const input: H3PromptAssistInput = { ...baseInput, style: "sensual" };
    const standardMessages = buildPromptAssistMessages(input);

    expect(buildPromptAssistMessages({ ...input, nsfw: false })).toEqual(standardMessages);
    for (const { content } of standardMessages) {
      expect(content).not.toContain(adultModeHeading);
      expect(content).not.toContain("创作分级");
    }
  });

  it.each([
    {
      name: "official 3-section base mode",
      format: "h3_official",
      images: 0,
      formatRules: [
        "T2VA, 3 Core Sections",
        "integrated_multimodal_description:",
        "strictly increasing timestamps",
        "<d>[Chinese] ...</d>",
      ],
    },
    {
      name: "official 6-section reference mode",
      format: "h3_official",
      images: 1,
      formatRules: [
        "Ref2VA, 6 Sections",
        "subject_definitions:",
        "Keep all shot cut timestamps strictly increasing",
        "<d>[Chinese] ...</d>",
        "(@图片1)",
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
    const [system, user] = buildPromptAssistMessages({ ...input, nsfw: true });

    for (const rule of formatRules) {
      expect(standardSystem.content).toContain(rule);
    }
    expect(system.content.startsWith(`${standardSystem.content}\n\n${adultModeHeading}\n`)).toBe(true);
    expect(system.content).toContain("Strictly consenting adult characters (18+) only");
    expect(system.content).toContain("Never depict minors or non-consensual content.");
    expect(user.content).toMatch(/风格倾向：性感氛围：[^\n]*慢推镜[^\n]*\n创作分级：18\+ 成人向模式/);
    if (images > 0) {
      expect(user.content).toContain("参考图 1 张：@图片1");
    }
  });

  it("routes 0-reference h3_official requests to Official Base 3-section format", () => {
    const [system, user] = buildPromptAssistMessages(baseInput);
    expect(system.content).toContain(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT);
    expect(system.content).toContain("integrated_multimodal_description");
    expect(system.content).toContain("overall_soundscape");
    expect(system.content).toContain("non_diegetic_music");
    expect(system.content).not.toContain("retention_analysis");
    expect(user.content).toContain("无已上传参考素材");
  });

  it("routes multi-asset h3_official requests to Ref2VA 6-section format bound to @图片N tags", () => {
    const [system, user] = buildPromptAssistMessages({
      ...baseInput,
      assetCounts: { images: 2, refVideos: 1, refAudios: 1 },
    });
    expect(system.content).toContain("subject_definitions:");
    expect(system.content).toContain("retention_analysis:");
    expect(system.content).toContain("@图片1, @图片2, @视频1, @音频1");
    expect(user.content).toContain("@图片1、@图片2");
  });

  it("supports two-stage Chinese script preview and compile stage", () => {
    const [scriptSystem] = buildPromptAssistMessages({
      ...baseInput,
      stage: "script",
    });
    expect(scriptSystem.content).toContain("第一阶段 · 中文分镜剧本确认");

    const [, compileUser] = buildPromptAssistMessages({
      ...baseInput,
      stage: "compile",
      draftScript: "[0-5s] 雨夜巷口，主角低声说：你迟到了。",
    });
    expect(compileUser.content).toContain("已确认的中文分镜剧本");
    expect(compileUser.content).toContain("你迟到了");
  });

  it("respects custom admin system prompt override", () => {
    const [system] = buildPromptAssistMessages(baseInput, "CUSTOM_DIRECTOR_RULES_V1");
    expect(system.content).toContain("CUSTOM_DIRECTOR_RULES_V1");
    expect(system.content).not.toContain(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT);
  });

  it("replaces only the base director prompt in adult mode and falls back for blank overrides", () => {
    const input = {
      ...baseInput,
      nsfw: true,
      assetCounts: { ...baseInput.assetCounts, images: 1 },
    };
    const customPrompt = "Favor wide compositions and practical lighting.";
    const defaultMessages = buildPromptAssistMessages(input);
    const [system, user] = buildPromptAssistMessages(input, ` \n${customPrompt}\n `);

    expect(defaultMessages[0].content).toContain(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT);
    expect(system.content).toBe(
      defaultMessages[0].content.replace(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT, customPrompt),
    );
    expect(system.content).toContain("Ref2VA, 6 Sections");
    expect(system.content).toContain("(@图片1)");
    expect(system.content).toContain(`\n\n${adultModeHeading}\n`);
    expect(system.content).toContain("Strictly consenting adult characters (18+) only");
    expect(user).toEqual(defaultMessages[1]);

    for (const blankPrompt of ["", " \n\t "]) {
      expect(buildPromptAssistMessages(input, blankPrompt)).toEqual(defaultMessages);
    }
  });
});

describe("H3 video prompt-assist API client", () => {
  it("strips accidental markdown code fences and clamps output under 4000 chars", async () => {
    const longBody = "A".repeat(4200);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "```text\n" + longBody + "\n```" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await generateH3VideoPrompt(
      {
        baseUrl: "https://api.deepseek.com",
        apiKey: "sk-test",
        model: "deepseek-chat",
        systemPrompt: "",
      },
      baseInput,
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.deepseek.com/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
    expect(res.model).toBe("deepseek-chat");
    expect(res.prompt.length).toBeLessThanOrEqual(3950);
    expect(res.prompt.startsWith("```")).toBe(false);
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
});
