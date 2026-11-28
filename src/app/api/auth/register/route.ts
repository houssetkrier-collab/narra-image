import { Role } from "@prisma/client";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { DEFAULT_INITIAL_CREDITS } from "@/lib/constants";
import { attachSessionCookie } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { requireTurnstile } from "@/lib/auth/turnstile";
import { fromPrismaRole } from "@/lib/prisma-mappers";
import { parseJsonBody, getErrorMessage, jsonError } from "@/lib/server/http";
import { recordUserIpFromRequest } from "@/lib/server/ip-log";
import { registerUser } from "@/lib/auth/register-user";
import { checkRegistrationCode } from "@/lib/auth/email-verification";
import { registerSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const body = registerSchema.parse(await parseJsonBody(request));
    await requireTurnstile("register", body.turnstileToken);
    const env = getEnv();
    const bootstrapInviteCode = env.BOOTSTRAP_INVITE_CODE?.trim();

    if (bootstrapInviteCode) {
      await db.inviteCode.upsert({
        where: {
          code: bootstrapInviteCode,
        },
        update: {},
        create: {
          code: bootstrapInviteCode,
          note: "初始管理员邀请码",
        },
      });
    }

    // bcrypt 约需上百毫秒，先在事务外算好，避免拉长事务持锁时间
    const passwordHash = await hashPassword(body.password);

    const result = await db.$transaction(async (tx) => {
      if (env.REGISTRATION_EMAIL_VERIFICATION_ENABLED && !(await checkRegistrationCode(tx, body))) {
        return { ok: false as const, message: "验证码错误或已过期，请重新获取" };
      }
      const registered = await registerUser(body, {
        bootstrapAdminEmail: env.BOOTSTRAP_ADMIN_EMAIL || undefined,
        initialCredits: DEFAULT_INITIAL_CREDITS,
        findUserByEmail: (email) =>
          tx.user.findUnique({
            where: { email },
            select: { email: true, id: true },
          }),
        findInviteByCode: (code) =>
          tx.inviteCode.findUnique({
            where: { code },
            select: { code: true, id: true, usedAt: true },
          }),
        hashPassword: async () => passwordHash,
        createUser: async (data) => {
          const user = await tx.user.create({
            data: {
              credits: data.credits,
              email: data.email,
              passwordHash: data.passwordHash,
              role: data.role === "admin" ? Role.ADMIN : Role.USER,
            },
          });

          return {
            credits: user.credits,
            email: user.email,
            id: user.id,
            passwordHash: user.passwordHash,
            role: fromPrismaRole(user.role),
          };
        },
        markInviteUsed: async ({ inviteId, userId }) => {
          // 条件占用：并发注册同码时只有一个事务能把 usedAt 从 null 写成非 null，
          // 其余 count=0 抛错回滚（用户创建一并撤销）
          const claimed = await tx.inviteCode.updateMany({
            where: { id: inviteId, usedAt: null },
            data: {
              usedAt: new Date(),
              usedById: userId,
            },
          });
          if (claimed.count === 0) {
            throw new Error("邀请码已失效");
          }
        },
      });
      if (registered.ok && env.REGISTRATION_EMAIL_VERIFICATION_ENABLED) {
        await tx.emailVerification.delete({ where: { email: body.email.trim().toLowerCase() } });
      }
      return registered;
    });

    if (!result.ok) {
      return jsonError(result.message, 400);
    }

    const response = NextResponse.json({
      data: {
        user: result.user,
      },
    });

    await attachSessionCookie(response, {
      role: result.user.role,
      userId: result.user.id,
    });

    await recordUserIpFromRequest(request, {
      userId: result.user.id,
      email: result.user.email,
      action: "register",
    });

    return response;
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
