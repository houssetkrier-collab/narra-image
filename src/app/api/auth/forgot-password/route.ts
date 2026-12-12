import { requireTurnstile } from "@/lib/auth/turnstile";
import { sendPasswordResetCode } from "@/lib/auth/password-reset";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";
import { recordUserIpFromRequest } from "@/lib/server/ip-log";
import { forgotPasswordSchema } from "@/lib/validators";

const GENERIC_SUCCESS_MESSAGE =
  "如果该邮箱已注册，重置验证码已发送，请查收邮件（10 分钟内有效）";

export async function POST(request: Request) {
  try {
    const body = forgotPasswordSchema.parse(await parseJsonBody(request));
    await requireTurnstile("login", body.turnstileToken);
    await sendPasswordResetCode(body.email);
    await recordUserIpFromRequest(request, {
      email: body.email.trim().toLowerCase(),
      action: "forgot_password",
    });
    return jsonOk({ message: GENERIC_SUCCESS_MESSAGE });
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
