import "server-only";

import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";

const TEN_MINUTES = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const LOCK_ID = 730119112;

function digest(email: string, inviteCode: string, code: string) {
  return createHmac("sha256", getEnv().AUTH_SECRET)
    .update(JSON.stringify([email, inviteCode, code])).digest("hex");
}

export async function sendRegistrationCode(emailInput: string, inviteCode: string) {
  const env = getEnv();
  if (!env.REGISTRATION_EMAIL_VERIFICATION_ENABLED || !env.RESEND_API_KEY || !env.RESEND_FROM) {
    throw new Error("邮箱验证服务暂不可用");
  }
  const email = emailInput.trim().toLowerCase();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const codeHash = digest(email, inviteCode, code);
  const now = new Date();

  await db.$transaction(async (tx) => {
    // 串行化额度检查，避免并发请求绕过免费发信配额。
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_ID})`;
    const [invite, existing, recent, daily, total] = await Promise.all([
      tx.inviteCode.findUnique({ where: { code: inviteCode }, select: { usedAt: true } }),
      tx.user.findUnique({ where: { email }, select: { id: true } }),
      tx.emailVerificationRequest.count({ where: { email, createdAt: { gte: new Date(now.getTime() - 60_000) } } }),
      tx.emailVerificationRequest.count({ where: { email, createdAt: { gte: new Date(now.getTime() - DAY) } } }),
      tx.emailVerificationRequest.count({ where: { createdAt: { gte: new Date(now.getTime() - DAY) } } }),
    ]);
    if (!invite || invite.usedAt) throw new Error("邀请码无效或已使用");
    if (existing) throw new Error("该邮箱已注册");
    if (recent || daily >= 5 || total >= 200) throw new Error("发送过于频繁，请稍后再试");
    await tx.emailVerification.upsert({
      where: { email },
      create: { email, inviteCode, codeHash, expiresAt: new Date(now.getTime() + TEN_MINUTES) },
      update: { inviteCode, codeHash, expiresAt: new Date(now.getTime() + TEN_MINUTES), attempts: 0, createdAt: now },
    });
    await tx.emailVerificationRequest.create({ data: { email } });
    await tx.emailVerificationRequest.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 2 * DAY) } } });
    await tx.emailVerification.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - DAY) } } });
  });

  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ sender: { name: "画图站", email: env.RESEND_FROM }, to: [{ email }], subject: "画图站注册验证码", textContent: `你的注册验证码是 ${code}，10 分钟内有效。请勿将验证码告诉他人。` }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error("发信服务返回错误");
  } catch {
    await db.emailVerification.deleteMany({ where: { email, codeHash } });
    throw new Error("验证码发送失败，请稍后重试");
  }
}

export async function checkRegistrationCode(
  tx: Prisma.TransactionClient,
  input: { email: string; inviteCode: string; verificationCode?: string },
) {
  const email = input.email.trim().toLowerCase();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_ID})`;
  const row = await tx.emailVerification.findUnique({ where: { email } });
  if (!row || row.expiresAt <= new Date() || row.attempts >= 5) return false;
  const candidate = /^\d{6}$/.test(input.verificationCode ?? "")
    ? digest(email, row.inviteCode, input.verificationCode!) : "";
  const valid = row.inviteCode === input.inviteCode.trim() &&
    candidate.length === row.codeHash.length &&
    timingSafeEqual(Buffer.from(candidate), Buffer.from(row.codeHash));
  if (!valid) {
    await tx.emailVerification.update({ where: { email }, data: { attempts: { increment: 1 } } });
    return false;
  }
  return true;
}
