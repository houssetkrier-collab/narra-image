// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ config: vi.fn(), words: vi.fn(), review: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { contentReview: { create: mocks.review } } }));
vi.mock("@/lib/moderation/config", () => ({ resolveModerationConfig: mocks.config }));
vi.mock("@/lib/moderation/sensitive-words", () => ({ matchSensitiveWords: mocks.words }));
vi.mock("@/lib/risk/engine", () => ({ recordModerationRiskEvent: mocks.audit }));
vi.mock("@/lib/storage/managed-image-storage", () => ({ detectManagedImageMime: vi.fn() }));
import { checkGenerationInput, MODERATION_BLOCK_MESSAGE } from "@/lib/moderation/check";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockResolvedValue({ isEnabled: true, sensitiveWordsEnabled: true, aiEnabled: false });
  mocks.words.mockReturnValue([]); mocks.review.mockResolvedValue({ id: "review-1" }); mocks.audit.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());
describe("moderation risk event integration", () => {
  it("records sensitive-word blocks against the review ID", async () => {
    mocks.words.mockReturnValue([{ word: "blocked", category: "sensitive" }]);
    expect(await checkGenerationInput({ userId: "user", prompt: "blocked" })).toEqual({ allowed: false, message: MODERATION_BLOCK_MESSAGE });
    expect(mocks.audit).toHaveBeenCalledWith({ userId: "user", sourceJobId: "review-1", reason: MODERATION_BLOCK_MESSAGE, metadata: { kind: "sensitive_word", hitWords: ["blocked"] } });
  });
  it("keeps sensitive-word blocking authoritative when risk auditing fails", async () => {
    mocks.words.mockReturnValue([{ word: "blocked" }]); mocks.audit.mockRejectedValue(new Error("offline"));
    expect(await checkGenerationInput({ userId: "user", prompt: "blocked" })).toEqual({ allowed: false, message: MODERATION_BLOCK_MESSAGE });
  });
  it("records AI blocks and still blocks when risk auditing fails", async () => {
    mocks.config.mockResolvedValue({ isEnabled: true, sensitiveWordsEnabled: false, aiEnabled: true, aiBaseUrl: "https://moderation.invalid/v1", aiApiKey: "test-key", aiModel: "test", aiThreshold: 0.5 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [{ flagged: true, category_scores: { sexual: 0.9 } }] }), { status: 200 })));
    mocks.audit.mockRejectedValue(new Error("offline"));
    expect(await checkGenerationInput({ userId: "user", prompt: "test", required: true })).toEqual({ allowed: false, message: MODERATION_BLOCK_MESSAGE });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ sourceJobId: "review-1", metadata: { kind: "ai_moderation", score: 0.9, category: "sexual" } }));
  });
  it("does not record allowed or disabled moderation as violations", async () => {
    expect(await checkGenerationInput({ userId: "user", prompt: "allowed" })).toEqual({ allowed: true });
    mocks.config.mockResolvedValue({ isEnabled: false });
    expect(await checkGenerationInput({ userId: "user", prompt: "disabled" })).toEqual({ allowed: true });
    expect(mocks.audit).not.toHaveBeenCalled(); expect(mocks.review).not.toHaveBeenCalled();
  });
});
