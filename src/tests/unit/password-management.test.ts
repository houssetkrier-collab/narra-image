import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attachSessionCookie: vi.fn(),
  clearSessionCookie: vi.fn(),
  db: {
    $transaction: vi.fn(),
    passwordResetCode: {
      deleteMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
  env: {
    AUTH_SECRET: "password-management-test-secret-0123456789",
    NODE_ENV: "test" as const,
    RESEND_API_KEY: "brevo-test-key",
    RESEND_FROM: "noreply@example.com",
  },
  getCurrentUserRecord: vi.fn(),
  hashPassword: vi.fn(async (p: string) => `hashed:${p}`),
  readSession: vi.fn(),
  recordActiveSessionIp: vi.fn(),
  recordUserIpFromRequest: vi.fn(),
  requireAdminRecord: vi.fn(),
  requireTurnstile: vi.fn(),
  verifyPassword: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/env", () => ({ getEnv: () => mocks.env }));
vi.mock("@/lib/auth/password", () => ({
  hashPassword: mocks.hashPassword,
  verifyPassword: mocks.verifyPassword,
}));
vi.mock("@/lib/auth/turnstile", () => ({
  requireTurnstile: mocks.requireTurnstile,
}));
vi.mock("@/lib/auth/session", () => ({
  attachSessionCookie: mocks.attachSessionCookie,
  clearSessionCookie: mocks.clearSessionCookie,
  readSession: mocks.readSession,
}));
vi.mock("@/lib/server/current-user", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/current-user")>(
    "@/lib/server/current-user",
  );
  return {
    ...actual,
    getCurrentUserRecord: mocks.getCurrentUserRecord,
    requireAdminRecord: mocks.requireAdminRecord,
  };
});
vi.mock("@/lib/server/ip-log", () => ({
  recordActiveSessionIp: mocks.recordActiveSessionIp,
  recordUserIpFromRequest: mocks.recordUserIpFromRequest,
}));

import {
  generateTemporaryPassword,
  resetPasswordWithCode,
  sendPasswordResetCode,
} from "@/lib/auth/password-reset";
import { createSessionToken, verifySessionToken } from "@/lib/auth/session-token";
import { POST as forgotPasswordRoute } from "@/app/api/auth/forgot-password/route";
import { POST as resetPasswordRoute } from "@/app/api/auth/reset-password/route";
import { POST as changePasswordRoute } from "@/app/api/me/password/route";
import { POST as adminResetPasswordRoute } from "@/app/api/admin/users/[id]/password/route";

describe("密码找回、修改与后台重置", () => {
  const email = "user@qq.com";
  const code = "654321";
  const codeHash = createHmac("sha256", mocks.env.AUTH_SECRET)
    .update(JSON.stringify(["password-reset", email, code]))
    .digest("hex");

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.env.RESEND_API_KEY = "brevo-test-key";
    mocks.env.RESEND_FROM = "noreply@example.com";
    mocks.hashPassword.mockImplementation(async (p: string) => `hashed:${p}`);
    mocks.requireTurnstile.mockResolvedValue(undefined);
    mocks.recordUserIpFromRequest.mockResolvedValue(undefined);
    mocks.db.$transaction.mockImplementation(async (arg: unknown) => {
      if (Array.isArray(arg)) {
        return Promise.all(arg);
      }
      throw new Error("unexpected transaction call");
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("generateTemporaryPassword", () => {
    it("生成包含大小写字母和数字且不含易混淆字符的临时密码", () => {
      for (let i = 0; i < 20; i += 1) {
        const pwd = generateTemporaryPassword(12);
        expect(pwd).toHaveLength(12);
        expect(pwd).toMatch(/[A-Z]/);
        expect(pwd).toMatch(/[a-z]/);
        expect(pwd).toMatch(/[2-9]/);
        expect(pwd).not.toMatch(/[0O1lI]/);
      }
    });
  });

  describe("sendPasswordResetCode", () => {
    it("未配置邮件通道时报错且不查库", async () => {
      mocks.env.RESEND_API_KEY = "";
      await expect(sendPasswordResetCode(email)).rejects.toThrow("暂不可用");
      expect(mocks.db.$transaction).not.toHaveBeenCalled();
    });

    it("防枚举：未注册或已封禁邮箱记录频控但不发信", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const tx = {
        $executeRaw: vi.fn(),
        user: { findUnique: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "u1", bannedAt: new Date() }) },
        emailVerificationRequest: {
          count: vi.fn().mockResolvedValue(0),
          create: vi.fn(),
          deleteMany: vi.fn(),
        },
        passwordResetCode: { upsert: vi.fn(), deleteMany: vi.fn() },
      };
      mocks.db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));

      await expect(sendPasswordResetCode("missing@qq.com")).resolves.toEqual({ delivered: false });
      await expect(sendPasswordResetCode("banned@qq.com")).resolves.toEqual({ delivered: false });
      expect(tx.emailVerificationRequest.create).toHaveBeenCalledTimes(2);
      expect(tx.passwordResetCode.upsert).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("触发频控上限时拒绝且不调用发信服务", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const tx = {
        $executeRaw: vi.fn(),
        user: { findUnique: vi.fn(async () => ({ id: "u1", bannedAt: null })) },
        emailVerificationRequest: {
          count: vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(5).mockResolvedValueOnce(10),
        },
      };
      mocks.db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));

      await expect(sendPasswordResetCode(email)).rejects.toThrow("频繁");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("正常注册用户通过 Brevo 发送 6 位重置验证码，发信失败则清理验证码", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce({ ok: false });
      vi.stubGlobal("fetch", fetchMock);
      const tx = {
        $executeRaw: vi.fn(),
        user: { findUnique: vi.fn(async () => ({ id: "u1", bannedAt: null })) },
        emailVerificationRequest: {
          count: vi.fn().mockResolvedValue(0),
          create: vi.fn(),
          deleteMany: vi.fn(),
        },
        passwordResetCode: { upsert: vi.fn(), deleteMany: vi.fn() },
      };
      mocks.db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));

      await expect(sendPasswordResetCode("  USER@QQ.COM ")).resolves.toEqual({ delivered: true });
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("https://api.brevo.com/v3/smtp/email");
      const payload = JSON.parse(options.body as string);
      expect(payload.to).toEqual([{ email }]);
      expect(payload.subject).toContain("密码重置");
      expect(payload.textContent).toMatch(/\d{6}/);

      await expect(sendPasswordResetCode(email)).rejects.toThrow("发送失败");
      expect(mocks.db.passwordResetCode.deleteMany).toHaveBeenCalledWith({
        where: { email, codeHash: expect.any(String) },
      });
    });
  });

  describe("resetPasswordWithCode", () => {
    it("校验通过时更新 passwordHash 与 passwordChangedAt 并删除验证码", async () => {
      const tx = {
        $executeRaw: vi.fn(),
        passwordResetCode: {
          findUnique: vi.fn(async () => ({
            email,
            codeHash,
            expiresAt: new Date(Date.now() + 60_000),
            attempts: 0,
          })),
          update: vi.fn(),
          deleteMany: vi.fn(),
        },
        user: {
          findUnique: vi.fn(async () => ({ id: "u1", email, bannedAt: null })),
          update: vi.fn(),
        },
      };
      mocks.db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));

      const result = await resetPasswordWithCode({
        email: "USER@QQ.COM",
        verificationCode: code,
        newPassword: "NewPassword123",
      });

      expect(result).toEqual({ ok: true, userId: "u1", email });
      expect(tx.user.update).toHaveBeenCalledWith({
        where: { id: "u1" },
        data: {
          passwordHash: "hashed:NewPassword123",
          passwordChangedAt: expect.any(Date),
        },
      });
      expect(tx.passwordResetCode.deleteMany).toHaveBeenCalledWith({ where: { email } });
    });

    it("验证码错误时递增 attempts，超过 5 次或过期直接拒绝", async () => {
      const row = {
        email,
        codeHash,
        expiresAt: new Date(Date.now() + 60_000),
        attempts: 0,
      };
      const tx = {
        $executeRaw: vi.fn(),
        passwordResetCode: {
          findUnique: vi.fn(async () => row),
          update: vi.fn(),
          deleteMany: vi.fn(),
        },
        user: { findUnique: vi.fn(), update: vi.fn() },
      };
      mocks.db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));

      const wrong = await resetPasswordWithCode({
        email,
        verificationCode: "000000",
        newPassword: "NewPassword123",
      });
      expect(wrong.ok).toBe(false);
      expect(tx.passwordResetCode.update).toHaveBeenCalledWith({
        where: { email },
        data: { attempts: { increment: 1 } },
      });

      row.attempts = 5;
      const locked = await resetPasswordWithCode({
        email,
        verificationCode: code,
        newPassword: "NewPassword123",
      });
      expect(locked.ok).toBe(false);
      expect(tx.user.update).not.toHaveBeenCalled();

      row.attempts = 0;
      row.expiresAt = new Date(Date.now() - 1_000);
      const expired = await resetPasswordWithCode({
        email,
        verificationCode: code,
        newPassword: "NewPassword123",
      });
      expect(expired.ok).toBe(false);
    });
  });

  describe("API 路由：forgot-password & reset-password", () => {
    it("forgot-password 校验 Turnstile 并返回防枚举统一提示", async () => {
      const tx = {
        $executeRaw: vi.fn(),
        user: { findUnique: vi.fn(async () => null) },
        emailVerificationRequest: {
          count: vi.fn().mockResolvedValue(0),
          create: vi.fn(),
          deleteMany: vi.fn(),
        },
        passwordResetCode: { upsert: vi.fn(), deleteMany: vi.fn() },
      };
      mocks.db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));

      const res = await forgotPasswordRoute(
        new Request("https://example.com/api/auth/forgot-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, turnstileToken: "ts-token" }),
        }),
      );
      expect(res.status).toBe(200);
      expect(mocks.requireTurnstile).toHaveBeenCalledWith("login", "ts-token");
      const json = await res.json();
      expect(json.data.message).toContain("如果该邮箱已注册");
    });

    it("reset-password 成功后清除现有会话 Cookie", async () => {
      const tx = {
        $executeRaw: vi.fn(),
        passwordResetCode: {
          findUnique: vi.fn(async () => ({
            email,
            codeHash,
            expiresAt: new Date(Date.now() + 60_000),
            attempts: 0,
          })),
          update: vi.fn(),
          deleteMany: vi.fn(),
        },
        user: {
          findUnique: vi.fn(async () => ({ id: "u1", email, bannedAt: null })),
          update: vi.fn(),
        },
      };
      mocks.db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));

      const res = await resetPasswordRoute(
        new Request("https://example.com/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            verificationCode: code,
            newPassword: "NewPassword123",
            turnstileToken: "ts-token",
          }),
        }),
      );
      expect(res.status).toBe(200);
      expect(mocks.requireTurnstile).toHaveBeenCalledWith("login", "ts-token");
      expect(mocks.clearSessionCookie).toHaveBeenCalledTimes(1);
    });
  });

  describe("POST /api/me/password", () => {
    it("未登录返回 401", async () => {
      mocks.getCurrentUserRecord.mockResolvedValue(null);
      const res = await changePasswordRoute(
        new Request("https://example.com/api/me/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ newPassword: "NewPassword123" }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("已设密码用户校验当前密码，通过后更新 passwordChangedAt 并续签当前设备 Cookie", async () => {
      mocks.getCurrentUserRecord.mockResolvedValue({ id: "u1" });
      mocks.db.user.findUnique.mockResolvedValue({
        id: "u1",
        email,
        role: "USER",
        passwordHash: "old-hash",
      });
      mocks.verifyPassword.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      const wrongRes = await changePasswordRoute(
        new Request("https://example.com/api/me/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ currentPassword: "wrong", newPassword: "NewPassword123" }),
        }),
      );
      expect(wrongRes.status).toBe(400);

      const okRes = await changePasswordRoute(
        new Request("https://example.com/api/me/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ currentPassword: "OldPassword123", newPassword: "NewPassword123" }),
        }),
      );
      expect(okRes.status).toBe(200);
      expect(mocks.db.user.update).toHaveBeenCalledWith({
        where: { id: "u1" },
        data: {
          passwordHash: "hashed:NewPassword123",
          passwordChangedAt: expect.any(Date),
        },
      });
      const changedAt: Date = mocks.db.user.update.mock.calls[0][0].data.passwordChangedAt;
      const cookieOpts = mocks.attachSessionCookie.mock.calls[0][2] as { issuedAtMs: number };
      expect(cookieOpts.issuedAtMs).toBeGreaterThanOrEqual(changedAt.getTime());
    });

    it("纯 OAuth 用户可免填当前密码直接补设登录密码", async () => {
      mocks.getCurrentUserRecord.mockResolvedValue({ id: "u_oauth" });
      mocks.db.user.findUnique.mockResolvedValue({
        id: "u_oauth",
        email: "oauth@example.com",
        role: "USER",
        passwordHash: null,
      });

      const res = await changePasswordRoute(
        new Request("https://example.com/api/me/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ newPassword: "FirstPassword123" }),
        }),
      );
      expect(res.status).toBe(200);
      expect(mocks.verifyPassword).not.toHaveBeenCalled();
      const json = await res.json();
      expect(json.data.hasPassword).toBe(true);
    });
  });

  describe("POST /api/admin/users/[id]/password", () => {
    it("非管理员返回 403，禁止对管理员本人重置，目标不存在返回 404", async () => {
      mocks.requireAdminRecord.mockRejectedValueOnce(new Error("没有管理员权限"));
      const unauth = await adminResetPasswordRoute(
        new Request("https://example.com/api/admin/users/u1/password", { method: "POST" }),
        { params: Promise.resolve({ id: "u1" }) },
      );
      expect(unauth.status).toBe(403);

      mocks.requireAdminRecord.mockResolvedValue({ id: "admin_1" });
      const selfRes = await adminResetPasswordRoute(
        new Request("https://example.com/api/admin/users/admin_1/password", { method: "POST" }),
        { params: Promise.resolve({ id: "admin_1" }) },
      );
      expect(selfRes.status).toBe(400);

      mocks.db.user.findUnique.mockResolvedValueOnce(null);
      const missingRes = await adminResetPasswordRoute(
        new Request("https://example.com/api/admin/users/missing/password", { method: "POST" }),
        { params: Promise.resolve({ id: "missing" }) },
      );
      expect(missingRes.status).toBe(404);
    });

    it("支持自动生成随机密码与指定自定义密码，并拒绝非法 JSON", async () => {
      mocks.requireAdminRecord.mockResolvedValue({ id: "admin_1" });
      mocks.db.user.findUnique.mockResolvedValue({ id: "u1", email });

      const badJson = await adminResetPasswordRoute(
        new Request("https://example.com/api/admin/users/u1/password", {
          method: "POST",
          body: "{bad",
        }),
        { params: Promise.resolve({ id: "u1" }) },
      );
      expect(badJson.status).toBe(400);

      const autoRes = await adminResetPasswordRoute(
        new Request("https://example.com/api/admin/users/u1/password", {
          method: "POST",
          body: "",
        }),
        { params: Promise.resolve({ id: "u1" }) },
      );
      expect(autoRes.status).toBe(200);
      const autoJson = await autoRes.json();
      expect(autoJson.data.temporaryPassword).toHaveLength(12);

      const customRes = await adminResetPasswordRoute(
        new Request("https://example.com/api/admin/users/u1/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: "CustomPass999" }),
        }),
        { params: Promise.resolve({ id: "u1" }) },
      );
      expect(customRes.status).toBe(200);
      const customJson = await customRes.json();
      expect(customJson.data.temporaryPassword).toBe("CustomPass999");
      expect(mocks.db.user.update).toHaveBeenLastCalledWith({
        where: { id: "u1" },
        data: {
          passwordHash: "hashed:CustomPass999",
          passwordChangedAt: expect.any(Date),
        },
      });
    });
  });

  describe("会话令牌毫秒级签发与旧会话失效", () => {
    it("createSessionToken 保留 iatMs 并可往返校验", async () => {
      const issuedAtMs = Date.now();
      const token = await createSessionToken(
        { userId: "u1", role: "user" },
        "test-secret",
        { issuedAtMs },
      );
      const payload = await verifySessionToken(token, "test-secret");
      expect(payload.iatMs).toBe(issuedAtMs);
      expect(payload.iat).toBe(Math.floor(issuedAtMs / 1000));
    });

    it("getCurrentUserRecord 拒绝早于 passwordChangedAt 签发的旧会话并放行新会话", async () => {
      const actualCurrentUser = await vi.importActual<
        typeof import("@/lib/server/current-user")
      >("@/lib/server/current-user");
      const changedAt = new Date("2026-12-12T15:50:00.500Z");

      mocks.readSession.mockResolvedValueOnce({
        userId: "u1",
        role: "user",
        issuedAtMs: changedAt.getTime() - 1,
      });
      mocks.db.user.findUnique.mockResolvedValueOnce({
        id: "u1",
        email,
        bannedAt: null,
        passwordChangedAt: changedAt,
        role: "USER",
        credits: 0,
        nickname: null,
        avatarUrl: null,
        oauthProvider: null,
        userNo: 59,
      });
      expect(await actualCurrentUser.getCurrentUserRecord()).toBeNull();

      mocks.readSession.mockResolvedValueOnce({
        userId: "u1",
        role: "user",
        issuedAtMs: changedAt.getTime(),
      });
      mocks.db.user.findUnique.mockResolvedValueOnce({
        id: "u1",
        email,
        bannedAt: null,
        passwordChangedAt: changedAt,
        role: "USER",
        credits: 0,
        nickname: null,
        avatarUrl: null,
        oauthProvider: null,
        userNo: 59,
      });
      const current = await actualCurrentUser.getCurrentUserRecord();
      expect(current?.id).toBe("u1");
    });
  });
});
