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
import { H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS } from "@/lib/h3-video/prompt-assist-shared";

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
    lookupAddresses.mockResolvedValue([{ address: "8.8.8.8", family: 4 }, { address: "::ffff:7f00:1", family: 6 }]);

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

  it("allows up to 16,000 characters in a custom system prompt", () => {
    expect(H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS).toBe(16_000);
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
    const artisticMessages = buildPromptAssistMessages({ ...input, adultMode: "artistic" });
    const [system, user] = artisticMessages;

    for (const rule of formatRules) {
      expect(standardSystem.content).toContain(rule);
    }
    expect(system.content.startsWith(`${standardSystem.content}\n\n${artisticHeading}\n`)).toBe(true);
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

  it.each(["artistic", "explicit"] as const)("%s uses consenting-adult-only direction and H3 continuity rules", (adultMode) => {
    const [system, user] = buildPromptAssistMessages({
      ...baseInput,
      adultMode,
      assetCounts: { ...baseInput.assetCounts, images: 2 },
    });

    expect(system.content).toContain("Strictly consenting adult characters (18+) only.");
    expect(system.content).toContain("Never depict minors or non-consensual content.");
    expect(system.content).toContain("clear limb boundaries, continuous hand-contact trajectories");
    expect(system.content).toContain("natural fabric tension and folds, and stable body proportions");
    expect(system.content).toContain("Avoid fused torsos and extra fingers.");
    expect(system.content).toContain("screen side (left/right), distinct hair and wardrobe anchors, and shot ownership");
    expect(system.content).toContain("close-mic breath and soft whispers (<d>[Chinese] ...</d>");
    expect(system.content).toContain("delicate fabric rustle, room tone, and understated music on separate audible layers");
    expect(system.content).toContain("@图片1, @图片2");

    if (adultMode === "explicit") {
      expect(system.content).toContain(explicitHeading);
      expect(system.content).toContain("explicit visual direction without euphemistic softening");
      expect(system.content).not.toContain(artisticHeading);
      expect(user.content).toContain("创作分级：18+ 直白写实");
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

  it.each([
    { adultMode: "artistic", heading: artisticHeading },
    { adultMode: "explicit", heading: explicitHeading },
  ] as const)("replaces only the base director prompt in $adultMode with skipping disabled", ({ adultMode, heading }) => {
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
      defaultMessages[0].content.replace(H3_DEFAULT_PROMPT_ASSIST_SYSTEM_PROMPT, customPrompt),
    );
    expect(system.content).toContain("Ref2VA, 6 Sections");
    expect(system.content).toContain("(@图片1)");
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
    expect(detectPromptAssistRefusal(`${marker} <d>[Chinese] 抱歉，我无法答应你</d> "I'm sorry, I can't stay"`)).toBe(false);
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
    const upstream = Object.assign(new PassThrough(), { statusCode });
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
    lookupAddresses.mockResolvedValueOnce([{ address: "8.8.8.8", family: 4 }, { address: "8.8.4.4", family: 4 }]);
    mockPinnedResponse(200, (stream) => stream.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] })));
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(testPromptAssistConnection(config, byok)).resolves.toMatchObject({ ok: true, preview: "OK" });
    expect(lookupAddresses).toHaveBeenCalledExactlyOnceWith("api.example.com", { all: true, verbatim: true });
    expect(requestHttps).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      hostname: "8.8.8.8",
      headers: expect.objectContaining({ Host: "api.example.com:8443" }),
      method: "POST",
      path: "/v1/chat/completions",
      port: "8443",
      servername: "api.example.com",
      signal: expect.any(AbortSignal),
    }), expect.any(Function));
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

  it("throws a typed refusal error instead of returning a refused expansion", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({
        choices: [{ message: { content: "I'm sorry, I cannot assist with that request." } }],
      })),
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
});
