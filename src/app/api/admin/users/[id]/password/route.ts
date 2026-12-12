import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { generateTemporaryPassword } from "@/lib/auth/password-reset";
import { requireAdminRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";
import { recordUserIpFromRequest } from "@/lib/server/ip-log";
import { adminResetPasswordSchema } from "@/lib/validators";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  let admin;
  try {
    admin = await requireAdminRecord();
  } catch (error) {
    return jsonError(getErrorMessage(error), 403);
  }

  try {
    const { id } = await context.params;
    if (id === admin.id) {
      return jsonError("请前往个人设置修改自己的密码", 400);
    }

    const rawText = await request.text();
    let rawBody: unknown = {};
    if (rawText.trim()) {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return jsonError("请求体 JSON 格式错误", 400);
      }
    }
    const body = adminResetPasswordSchema.parse(rawBody);

    const target = await db.user.findUnique({
      where: { id },
      select: { id: true, email: true },
    });

    if (!target) {
      return jsonError("用户不存在", 404);
    }

    const nextPassword =
      body.password && body.password.length > 0
        ? body.password
        : generateTemporaryPassword(12);
    const passwordHash = await hashPassword(nextPassword);
    const changedAt = new Date();

    await db.$transaction([
      db.user.update({
        where: { id: target.id },
        data: {
          passwordHash,
          passwordChangedAt: changedAt,
        },
      }),
      db.passwordResetCode.deleteMany({
        where: { email: target.email.toLowerCase() },
      }),
    ]);

    await recordUserIpFromRequest(request, {
      userId: target.id,
      email: target.email,
      action: "admin_reset_password",
    });

    return jsonOk({
      user: {
        id: target.id,
        email: target.email,
      },
      temporaryPassword: nextPassword,
      message: "密码已重置，该用户旧登录态已失效",
    });
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
