import { NextResponse } from "next/server";

import { clearSessionCookie } from "@/lib/auth/session";
import { requireTurnstile } from "@/lib/auth/turnstile";
import { resetPasswordWithCode } from "@/lib/auth/password-reset";
import { getErrorMessage, jsonError, parseJsonBody } from "@/lib/server/http";
import { recordUserIpFromRequest } from "@/lib/server/ip-log";
import { resetPasswordSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const body = resetPasswordSchema.parse(await parseJsonBody(request));
    await requireTurnstile("login", body.turnstileToken);

    const result = await resetPasswordWithCode({
      email: body.email,
      verificationCode: body.verificationCode,
      newPassword: body.newPassword,
    });

    if (!result.ok) {
      return jsonError(result.message, result.status);
    }

    await recordUserIpFromRequest(request, {
      userId: result.userId,
      email: result.email,
      action: "reset_password",
    });

    const response = NextResponse.json({
      data: {
        message: "密码已重置，请使用新密码登录",
      },
    });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
