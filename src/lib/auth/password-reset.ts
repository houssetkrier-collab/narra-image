import "server-only";

import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { hashPassword } from "@/lib/auth/password";
import {
  EMAIL_RATE_LIMIT_LOCK_ID,
  isEmailDeliveryConfigured,
  sendBrevoEmail,
} from "@/lib/auth/email-delivery";

const TEN_MINUTES = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const ALL_READABLE = `${UPPER}${LOWER}${DIGITS}`;

function digestResetCode(email: string, code: string) {
  return createHmac("sha256", getEnv().AUTH_SECRET)
    .update(JSON.stringify(["password-reset", email, code]))
    .digest("hex");
}

export function generateTemporaryPassword(length = 12): string {
  const safeLength = Math.max(8, Math.min(32, length));
  const chars: string[] = [
    UPPER[randomInt(0, UPPER.length)],
    LOWER[randomInt(0, LOWER.length)],
    DIGITS[randomInt(0, DIGITS.length)],
  ];
  while (chars.length < safeLength) {
    chars.push(ALL_READABLE[randomInt(0, ALL_READABLE.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

export async function sendPasswordResetCode(
  emailInput: string,
): Promise<{ delivered: boolean }> {
  if (!isEmailDeliveryConfigured()) {
    throw new Error("邮箱找回服务暂不可用，请联系管理员重置密码");
  }

  const email = emailInput.trim().toLowerCase();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const codeHash = digestResetCode(email, code);
  const now = new Date();

  const shouldSend = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${EMAIL_RATE_LIMIT_LOCK_ID})`;

    const [user, recent, daily, total] = await Promise.all([
      tx.user.findUnique({
        where: { email },
        select: { id: true, bannedAt: true },
      }),
      tx.emailVerificationRequest.count({
        where: { email, createdAt: { gte: new Date(now.getTime() - 60_000) } },
      }),
      tx.emailVerificationRequest.count({
        where: { email, createdAt: { gte: new Date(now.getTime() - DAY) } },
      }),
      tx.emailVerificationRequest.count({
        where: { createdAt: { gte: new Date(now.getTime() - DAY) } },
      }),
    ]);

    if (recent || daily >= 5 || total >= 200) {
      throw new Error("发送过于频繁，请稍后再试");
    }

    await tx.emailVerificationRequest.create({ data: { email } });
    await tx.emailVerificationRequest.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - 2 * DAY) } },
    });
    await tx.passwordResetCode.deleteMany({
      where: { expiresAt: { lt: new Date(now.getTime() - DAY) } },
    });

    // 防邮箱枚举：未注册或已封禁账号同样记录频控并静默返回，不发送邮件
    if (!user || user.bannedAt) {
      return false;
    }

    await tx.passwordResetCode.upsert({
      where: { email },
      create: {
        email,
        codeHash,
        expiresAt: new Date(now.getTime() + TEN_MINUTES),
      },
      update: {
        codeHash,
        expiresAt: new Date(now.getTime() + TEN_MINUTES),
        attempts: 0,
        createdAt: now,
      },
    });

    return true;
  });

  if (!shouldSend) {
    return { delivered: false };
  }

  try {
    await sendBrevoEmail({
      to: email,
      subject: "画图站密码重置验证码",
      textContent: `你正在重置画图站登录密码，验证码是 ${code}，10 分钟内有效。如果不是本人操作，请忽略此邮件。`,
    });
  } catch {
    await db.passwordResetCode.deleteMany({ where: { email, codeHash } });
    throw new Error("验证码发送失败，请稍后重试");
  }

  return { delivered: true };
}

export type PasswordResetResult =
  | { ok: true; userId: string; email: string }
  | { ok: false; status: number; message: string };

export async function resetPasswordWithCode(input: {
  email: string;
  verificationCode: string;
  newPassword: string;
}): Promise<PasswordResetResult> {
  const email = input.email.trim().toLowerCase();
  const verificationCode = input.verificationCode.trim();

  // bcrypt 在事务外计算，避免拉长锁持有时间
  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date();

  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${EMAIL_RATE_LIMIT_LOCK_ID})`;

    const row = await tx.passwordResetCode.findUnique({ where: { email } });
    if (!row || row.expiresAt <= now || row.attempts >= MAX_ATTEMPTS) {
      return {
        ok: false as const,
        status: 400,
        message: "验证码错误或已过期，请重新获取",
      };
    }

    const candidate = /^\d{6}$/.test(verificationCode)
      ? digestResetCode(email, verificationCode)
      : "";
    const valid =
      candidate.length === row.codeHash.length &&
      timingSafeEqual(Buffer.from(candidate), Buffer.from(row.codeHash));

    if (!valid) {
      await tx.passwordResetCode.update({
        where: { email },
        data: { attempts: { increment: 1 } },
      });
      return {
        ok: false as const,
        status: 400,
        message: "验证码错误或已过期，请重新获取",
      };
    }

    const user = await tx.user.findUnique({
      where: { email },
      select: { id: true, email: true, bannedAt: true },
    });

    if (!user) {
      await tx.passwordResetCode.deleteMany({ where: { email } });
      return {
        ok: false as const,
        status: 400,
        message: "验证码错误或已过期，请重新获取",
      };
    }

    if (user.bannedAt) {
      await tx.passwordResetCode.deleteMany({ where: { email } });
      return {
        ok: false as const,
        status: 403,
        message: "账号已被封禁，无法重置密码",
      };
    }

    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordChangedAt: now,
      },
    });
    await tx.passwordResetCode.deleteMany({ where: { email } });

    return {
      ok: true as const,
      userId: user.id,
      email: user.email,
    };
  });
}
