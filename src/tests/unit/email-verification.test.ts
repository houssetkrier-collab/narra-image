import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  db: { $transaction: vi.fn(), emailVerification: { deleteMany: vi.fn() } },
  env: { AUTH_SECRET: "verification-test-secret", REGISTRATION_EMAIL_VERIFICATION_ENABLED: true, RESEND_API_KEY: "test", RESEND_FROM: "test@example.com" },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/env", () => ({ getEnv: () => mocks.env }));

import { checkRegistrationCode, sendRegistrationCode } from "@/lib/auth/email-verification";

describe("注册邮箱验证码", () => {
  const input = { email: "test@example.com", inviteCode: "INVITE", verificationCode: "012345" };
  const hash = createHmac("sha256", mocks.env.AUTH_SECRET).update(JSON.stringify([input.email, input.inviteCode, input.verificationCode])).digest("hex");
  let row: { email: string; inviteCode: string; codeHash: string; expiresAt: Date; attempts: number };
  let tx: { $executeRaw: ReturnType<typeof vi.fn>; emailVerification: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> } };
  beforeEach(() => {
    vi.clearAllMocks();
    row = { email: input.email, inviteCode: input.inviteCode, codeHash: hash, expiresAt: new Date(Date.now() + 60_000), attempts: 0 };
    tx = { $executeRaw: vi.fn(), emailVerification: { findUnique: vi.fn(() => row), update: vi.fn() } };
  });
  afterEach(() => vi.unstubAllGlobals());

  it("只接受相同邮箱和邀请码对应的有效验证码", async () => {
    expect(await checkRegistrationCode(tx as unknown as Prisma.TransactionClient, input)).toBe(true);
    expect(await checkRegistrationCode(tx as unknown as Prisma.TransactionClient, { ...input, inviteCode: "OTHER" })).toBe(false);
    expect(tx.emailVerification.update).toHaveBeenCalled();
  });

  it("拒绝过期或已错误五次的验证码", async () => {
    row.expiresAt = new Date(Date.now() - 1);
    expect(await checkRegistrationCode(tx as unknown as Prisma.TransactionClient, input)).toBe(false);
    row.expiresAt = new Date(Date.now() + 60_000);
    row.attempts = 5;
    expect(await checkRegistrationCode(tx as unknown as Prisma.TransactionClient, input)).toBe(false);
  });

  it("未配置发信服务时不创建验证码", async () => {
    mocks.env.REGISTRATION_EMAIL_VERIFICATION_ENABLED = false;
    await expect(sendRegistrationCode(input.email, input.inviteCode)).rejects.toThrow("暂不可用");
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    mocks.env.REGISTRATION_EMAIL_VERIFICATION_ENABLED = true;
  });

  it("达到全站发信上限时不调用邮件服务", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    const limited = {
      $executeRaw: vi.fn(),
      inviteCode: { findUnique: vi.fn(async () => ({ usedAt: null })) },
      user: { findUnique: vi.fn(async () => null) },
      emailVerificationRequest: { count: vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(0).mockResolvedValueOnce(200) },
    };
    mocks.db.$transaction.mockImplementation(async (fn) => fn(limited));
    await expect(sendRegistrationCode(input.email, input.inviteCode)).rejects.toThrow("频繁");
    expect(send).not.toHaveBeenCalled();
  });

  it("通过 Brevo 发送注册验证码", async () => {
    const send = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", send);
    const prepare = {
      $executeRaw: vi.fn(),
      inviteCode: { findUnique: vi.fn(async () => ({ usedAt: null })) },
      user: { findUnique: vi.fn(async () => null) },
      emailVerificationRequest: { count: vi.fn().mockResolvedValue(0), create: vi.fn(), deleteMany: vi.fn() },
      emailVerification: { upsert: vi.fn(), deleteMany: vi.fn() },
    };
    mocks.db.$transaction.mockImplementation(async (fn) => fn(prepare));
    await sendRegistrationCode(input.email, input.inviteCode);
    const [url, options] = send.mock.calls[0];
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(options.headers["api-key"]).toBe("test");
    const body = JSON.parse(options.body);
    expect(body.sender.email).toBe("test@example.com");
    expect(body.to).toEqual([{ email: input.email }]);
    expect(body.textContent).toMatch(/\d{6}/);
  });

  it("发信失败时废弃已生成的验证码", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const prepare = {
      $executeRaw: vi.fn(),
      inviteCode: { findUnique: vi.fn(async () => ({ usedAt: null })) },
      user: { findUnique: vi.fn(async () => null) },
      emailVerificationRequest: { count: vi.fn().mockResolvedValue(0), create: vi.fn(), deleteMany: vi.fn() },
      emailVerification: { upsert: vi.fn(), deleteMany: vi.fn() },
    };
    mocks.db.$transaction.mockImplementation(async (fn) => fn(prepare));
    await expect(sendRegistrationCode(input.email, input.inviteCode)).rejects.toThrow("发送失败");
    expect(mocks.db.emailVerification.deleteMany).toHaveBeenCalledWith({ where: { email: input.email, codeHash: expect.any(String) } });
  });
});
