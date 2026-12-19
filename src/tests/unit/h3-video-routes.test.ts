// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RiskEnforcementError } from "@/lib/risk/contracts";

const mocks = vi.hoisted(() => ({
  requireCurrentUserRecord: vi.fn(),
  requireAdminRecord: vi.fn(),
  requireTurnstile: vi.fn(),
  assertUserGenerationAllowed: vi.fn(),
  submitH3VideoJob: vi.fn(),
  listUserH3VideoJobs: vi.fn(),
  getH3VideoConfig: vi.fn(),
  getH3VideoAdminConfigDTO: vi.fn(),
  saveH3VideoConfig: vi.fn(),
  uploadH3Asset: vi.fn(),
  fetchH3Presets: vi.fn(),
  clearH3PresetCache: vi.fn(),
  testR2Connection: vi.fn(),
  testPromptAssistConnection: vi.fn(),
  generateH3VideoPrompt: vi.fn(),
  consumeH3PromptAssistQuota: vi.fn(),
  grantVideoQuota: vi.fn(),
  getTodaySiteDailyVideoUsed: vi.fn(async () => 4),
}));

vi.mock("@/lib/server/current-user", () => ({
  requireCurrentUserRecord: mocks.requireCurrentUserRecord,
  requireAdminRecord: mocks.requireAdminRecord,
}));
vi.mock("@/lib/auth/turnstile", () => ({
  requireTurnstile: mocks.requireTurnstile,
}));
vi.mock("@/lib/risk/engine", () => ({
  assertUserGenerationAllowed: mocks.assertUserGenerationAllowed,
}));
vi.mock("@/lib/h3-video/service", () => ({
  submitH3VideoJob: mocks.submitH3VideoJob,
  listUserH3VideoJobs: mocks.listUserH3VideoJobs,
}));
vi.mock("@/lib/h3-video/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/config")>(),
  getH3VideoConfig: mocks.getH3VideoConfig,
  getH3VideoAdminConfigDTO: mocks.getH3VideoAdminConfigDTO,
  saveH3VideoConfig: mocks.saveH3VideoConfig,
}));
vi.mock("@/lib/h3-video/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/client")>(),
  uploadH3Asset: mocks.uploadH3Asset,
  fetchH3Presets: mocks.fetchH3Presets,
  clearH3PresetCache: mocks.clearH3PresetCache,
}));
vi.mock("@/lib/h3-video/r2-storage", () => ({
  testR2Connection: mocks.testR2Connection,
}));
vi.mock("@/lib/h3-video/prompt-assist", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/prompt-assist")>(),
  generateH3VideoPrompt: mocks.generateH3VideoPrompt,
  testPromptAssistConnection: mocks.testPromptAssistConnection,
  consumeH3PromptAssistQuota: mocks.consumeH3PromptAssistQuota,
}));
vi.mock("@/lib/h3-video/quota", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/h3-video/quota")>(),
  grantVideoQuota: mocks.grantVideoQuota,
  getTodaySiteDailyVideoUsed: mocks.getTodaySiteDailyVideoUsed,
}));
vi.mock("@/lib/db", () => ({
  db: { h3VideoJob: { count: vi.fn(async () => 0) } },
}));

import { POST as postJobs } from "@/app/api/video/jobs/route";
import { POST as postUploads } from "@/app/api/video/uploads/route";
import { POST as postPromptAssist } from "@/app/api/video/prompt-assist/route";
import { GET as getAdminVideoConfig, PATCH as patchAdminVideoConfig, POST as postAdminVideoConfig } from "@/app/api/admin/video-config/route";
import { POST as postAdminVideoQuota } from "@/app/api/admin/users/[id]/video-quota/route";
import { resetH3UploadRateLimitForTests } from "@/lib/h3-video/upload-rate-limit";

const regularUser = { id: "u-1", role: "USER" as const, email: "u1@example.test" };
const adminUser = { id: "admin-1", role: "ADMIN" as const, email: "admin@example.test" };
const enabledConfig = {
  enabled: true,
  baseUrl: "https://h3.example.test",
  cardCode: "card-123",
  siteDailyLimit: 20,
  dailyLimitPerUser: 1,
  maxActivePerUser: 1,
  r2: {
    endpoint: "https://env-s3.example.test",
    bucket: "env-bucket",
    publicBaseUrl: "",
    accessKeyId: "env-ak",
    secretAccessKey: "env-super-secret",
    source: "env" as const,
  },
  dbR2SecretAccessKey: "",
  promptAssistEnabled: true,
  promptAssist: {
    baseUrl: "https://site-ai.example.test/v1",
    apiKey: "site-key",
    model: "deepseek-chat",
    systemPrompt: "SECRET_SITE_PROMPT",
  },
  dbPromptAssistApiKey: "site-key",
  updatedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  resetH3UploadRateLimitForTests();
  mocks.requireCurrentUserRecord.mockResolvedValue(regularUser);
  mocks.requireAdminRecord.mockResolvedValue(adminUser);
  mocks.requireTurnstile.mockResolvedValue(undefined);
  mocks.assertUserGenerationAllowed.mockResolvedValue(undefined);
  mocks.getH3VideoConfig.mockResolvedValue(enabledConfig);
  mocks.consumeH3PromptAssistQuota.mockReturnValue(true);
});

describe("H3 video API route hardening", () => {
  it("preserves RiskEnforcementError status, code, and Retry-After on POST /api/video/jobs", async () => {
    mocks.submitH3VideoJob.mockRejectedValue(
      new RiskEnforcementError({
        code: "USER_RISK_COOLDOWN",
        status: 429,
        retryAfterSeconds: 180,
        message: "账号处于风控冷却期",
      }),
    );

    const res = await postJobs(
      new Request("https://app.example.test/api/video/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modeName: "standard", prompt: "雨夜霓虹镜头" }),
      }),
    );

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("180");
    await expect(res.json()).resolves.toMatchObject({ code: "USER_RISK_COOLDOWN" });
  });

  it("enforces risk checks, Content-Length cap, and image magic validation on POST /api/video/uploads", async () => {
    mocks.assertUserGenerationAllowed.mockRejectedValueOnce(
      new RiskEnforcementError({ code: "USER_BANNED", status: 403, message: "账号已被封禁" }),
    );
    const bannedRes = await postUploads(
      new Request("https://app.example.test/api/video/uploads", { method: "POST" }),
    );
    expect(bannedRes.status).toBe(403);

    const tooLargeRes = await postUploads(
      new Request("https://app.example.test/api/video/uploads", {
        method: "POST",
        headers: { "Content-Length": String(70 * 1024 * 1024) },
      }),
    );
    expect(tooLargeRes.status).toBe(413);

    const fakeForm = new FormData();
    fakeForm.append("kind", "image");
    fakeForm.append("file", new File(["<html>not-an-image</html>"], "fake.png", { type: "image/png" }));
    const badMagicRes = await postUploads(
      new Request("https://app.example.test/api/video/uploads", {
        method: "POST",
        body: fakeForm,
      }),
    );
    expect(badMagicRes.status).toBe(400);
    expect(mocks.uploadH3Asset).not.toHaveBeenCalled();
  });

  it("enforces risk checks and redacts site debug metadata on POST /api/video/prompt-assist", async () => {
    mocks.assertUserGenerationAllowed.mockRejectedValueOnce(
      new RiskEnforcementError({ code: "USER_RISK_COOLDOWN", status: 429, retryAfterSeconds: 60, message: "冷却中" }),
    );
    const blocked = await postPromptAssist(
      new Request("https://app.example.test/api/video/prompt-assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea: "雨夜街景", modeName: "standard" }),
      }),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBe("60");

    mocks.generateH3VideoPrompt.mockResolvedValue({
      prompt: "ok",
      model: "deepseek-chat",
      finishReason: "stop",
      truncated: false,
      strippedTags: [],
      lint: { status: "ok", chars: 2, softMin: 1, softMax: 100, hardMax: 1000, subPartCount: 1, shotCount: 1, issues: [] },
      latencyMs: 50,
      debug: {
        model: "deepseek-chat",
        endpointHost: "site",
        stream: false,
        temperature: 0.5,
        maxTokens: 4096,
        finishReason: "stop",
        truncated: false,
        latencyMs: 50,
        visionCount: 0,
        strippedTags: [],
        systemPreview: "[站长公共通道系统提示词已隐藏]",
        userPreview: "u",
      },
    });

    const okRes = await postPromptAssist(
      new Request("https://app.example.test/api/video/prompt-assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea: "雨夜街景", modeName: "standard", stream: false }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(mocks.fetchH3Presets).not.toHaveBeenCalled();
    expect(mocks.generateH3VideoPrompt).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ redactSiteDebug: true, enforcePublicHttps: false }),
    );
  });

  it("returns 401/403 on admin H3 routes and prevents env S3 secret reuse against a custom R2 endpoint", async () => {
    mocks.requireAdminRecord.mockRejectedValueOnce(new Error("请先登录"));
    expect((await getAdminVideoConfig()).status).toBe(401);

    mocks.requireAdminRecord.mockRejectedValueOnce(new Error("没有管理员权限"));
    const forbiddenPatch = await patchAdminVideoConfig(
      new Request("https://app.example.test/api/admin/video-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
    );
    expect(forbiddenPatch.status).toBe(403);

    // Testing a custom R2 endpoint without providing a DB secret must NOT borrow env S3_SECRET_ACCESS_KEY
    const testCustomR2 = await postAdminVideoConfig(
      new Request("https://app.example.test/api/admin/video-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test_r2",
          r2Endpoint: "https://attacker-or-new-r2.example.test",
          r2Bucket: "my-bucket",
          r2AccessKeyId: "my-ak",
        }),
      }),
    );
    expect(testCustomR2.status).toBe(400);
    expect(mocks.testR2Connection).not.toHaveBeenCalled();
  });

  it("returns 403 for non-admin and 400 when permanent video quota deduction exceeds balance", async () => {
    mocks.requireAdminRecord.mockRejectedValueOnce(new Error("没有管理员权限"));
    const forbidden = await postAdminVideoQuota(
      new Request("https://app.example.test/api/admin/users/u-1/video-quota", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
      { params: Promise.resolve({ id: "u-1" }) },
    );
    expect(forbidden.status).toBe(403);

    mocks.grantVideoQuota.mockResolvedValue({ status: "insufficient", remaining: 2 });
    const overDeduct = await postAdminVideoQuota(
      new Request("https://app.example.test/api/admin/users/u-1/video-quota", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: "11111111-1111-4111-8111-111111111111",
          amount: -5,
        }),
      }),
      { params: Promise.resolve({ id: "u-1" }) },
    );
    expect(overDeduct.status).toBe(400);
    await expect(overDeduct.json()).resolves.toMatchObject({
      error: expect.stringContaining("当前仅剩 2 次"),
    });
  });

  it("saves siteDailyLimit via PATCH /api/admin/video-config and reports todaySiteDailyUsed on GET", async () => {
    mocks.saveH3VideoConfig.mockResolvedValueOnce({
      ...enabledConfig,
      hasCardCode: true,
      cardCodePreview: "card-1••••",
      siteDailyLimit: 30,
      r2Endpoint: "",
      r2Bucket: "",
      r2PublicBaseUrl: "",
      r2AccessKeyId: "",
      hasR2Secret: false,
      r2Configured: true,
      r2Source: "env",
      promptAssistBaseUrl: "",
      promptAssistModel: "",
      hasPromptAssistApiKey: false,
      promptAssistApiKeyPreview: "",
      promptAssistSystemPrompt: "",
      promptAssistConfigured: false,
    });
    const patched = await patchAdminVideoConfig(
      new Request("https://app.example.test/api/admin/video-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          baseUrl: "https://h3.example.test",
          siteDailyLimit: 30,
          dailyLimitPerUser: 2,
          maxActivePerUser: 1,
        }),
      }),
    );
    expect(patched.status).toBe(200);
    expect(mocks.saveH3VideoConfig).toHaveBeenCalledWith(
      expect.objectContaining({ siteDailyLimit: 30, dailyLimitPerUser: 2 }),
    );

    mocks.getH3VideoAdminConfigDTO.mockResolvedValueOnce({ siteDailyLimit: 30 });
    const fetched = await getAdminVideoConfig();
    expect(fetched.status).toBe(200);
    await expect(fetched.json()).resolves.toMatchObject({
      data: {
        config: { siteDailyLimit: 30 },
        stats: { todaySiteDailyUsed: 4 },
      },
    });
  });
});
