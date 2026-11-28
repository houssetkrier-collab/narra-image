import { describe, expect, it } from "vitest";
import { consumeWebGenerationRequest } from "@/lib/generation/web-rate-limit";

describe("网页生成限流", () => {
  it("按账户滚动限制五次请求，拒绝的请求不延长窗口", () => {
    const start = 100_000;
    for (let i = 0; i < 5; i++) {
      expect(consumeWebGenerationRequest("first", start + i)).toBe(true);
    }
    expect(consumeWebGenerationRequest("first", start + 59_999)).toBe(false);
    expect(consumeWebGenerationRequest("another", start + 59_999)).toBe(true);
    expect(consumeWebGenerationRequest("first", start + 60_000)).toBe(true);
    expect(consumeWebGenerationRequest("first", start + 60_000)).toBe(false);
  });
});
