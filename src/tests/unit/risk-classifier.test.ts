import { describe, expect, it } from "vitest";
import { classifyGenerationFailure } from "@/lib/risk/classifier";

describe("risk failure classifier", () => {
  it.each([
    "nudity", "sexuality", "erotic", "sexual", "nsfw", "explicit", "content_policy_violation",
    "safety_policy", "guardrails around nudity", "violate our guardrails", "porn",
    "裸露", "裸体", "移除衣物", "去除衣物", "外衣移除", "露骨性行为", "性器官", "色情", "脱衣", "不雅",
  ])("recognizes guardrail keyword %s", (word) => {
    expect(classifyGenerationFailure(`upstream rejected: ${word.toUpperCase()}`)).toMatchObject({ category: "nsfw_guardrail" });
  });
  it.each([
    "timeout", "timed out", "i/o timeout", "dial tcp", "econnrefused", "econnreset", "etimedout",
    "http 500", "http 502", "http 503", "http 504", "http 401", "http 429", "rate limit",
    "authentication_error", "密钥无效", "不支持的图片模型", "渠道暂不可用",
  ])("recognizes infrastructure keyword %s", (word) => {
    expect(classifyGenerationFailure(`upstream: ${word.toUpperCase()}`)).toMatchObject({ category: "infra_transient" });
  });
  it("prioritizes guardrail signals over infrastructure errors", () => {
    expect(classifyGenerationFailure("HTTP 503 timed out: NSFW 裸露")).toEqual({ category: "nsfw_guardrail", matchedKeywords: ["nsfw", "裸露"] });
  });
  it("normalizes, deduplicates and ignores empty custom keywords without mutating input", () => {
    const keywords = Object.freeze([" Custom RULE ", "custom rule", "", "   ", "ＮＳＦＷ"]);
    expect(classifyGenerationFailure("CUSTOM RULE and ＮＳＦＷ", keywords)).toEqual({ category: "nsfw_guardrail", matchedKeywords: ["nsfw", "custom rule"] });
    expect(keywords[0]).toBe(" Custom RULE ");
  });
  it("applies custom guardrails before infrastructure matching", () => {
    expect(classifyGenerationFailure("HTTP 401 special refusal", [" special refusal "]).category).toBe("nsfw_guardrail");
  });
  it.each([null, undefined, "", " ", "invalid image dimensions", "HTTP 400 Bad Request"])("handles other/empty input %s", (message) => {
    expect(classifyGenerationFailure(message, ["", " "])).toEqual({ category: "client_or_other", matchedKeywords: [] });
  });
});
