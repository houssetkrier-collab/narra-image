import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { attachSessionCookie } from "@/lib/auth/session";
import { fromPrismaRole } from "@/lib/prisma-mappers";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, parseJsonBody } from "@/lib/server/http";
import { recordUserIpFromRequest } from "@/lib/server/ip-log";
import { changePasswordSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const sessionUser = await getCurrentUserRecord();
    if (!sessionUser) {
      return jsonError("未登录", 401);
    }

    const body = changePasswordSchema.parse(await parseJsonBody(request));
    const record = await db.user.findUnique({
      where: { id: sessionUser.id },
      select: {
        id: true,
        email: true,
        role: true,
        passwordHash: true,
      },
    });

    if (!record) {
      return jsonError("用户不存在", 404);
    }

    const hadPassword = record.passwordHash !== null;
    if (hadPassword) {
      if (!body.currentPassword) {
        return jsonError("请输入当前密码", 400);
      }
      const isValid = await verifyPassword(
        body.currentPassword,
        record.passwordHash!,
      );
      if (!isValid) {
        return jsonError("当前密码错误", 400);
      }
      if (body.currentPassword === body.newPassword) {
        return jsonError("新密码不能与当前密码相同", 400);
      }
    }

    const nextHash = await hashPassword(body.newPassword);
    const changedAt = new Date();

    await db.$transaction([
      db.user.update({
        where: { id: record.id },
        data: {
          passwordHash: nextHash,
          passwordChangedAt: changedAt,
        },
      }),
      db.passwordResetCode.deleteMany({
        where: { email: record.email.toLowerCase() },
      }),
    ]);

    const response = NextResponse.json({
      data: {
        hasPassword: true,
        message: hadPassword
          ? "密码已更新，其他设备的登录状态已失效"
          : "登录密码已设置",
      },
    });

    await attachSessionCookie(
      response,
      {
        role: fromPrismaRole(record.role),
        userId: record.id,
      },
      {
        issuedAtMs: Math.max(Date.now(), changedAt.getTime()),
      },
    );

    await recordUserIpFromRequest(request, {
      userId: record.id,
      email: record.email,
      action: hadPassword ? "change_password" : "set_password",
    });

    return response;
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
