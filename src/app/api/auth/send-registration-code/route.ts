import { requireTurnstile } from "@/lib/auth/turnstile";
import { sendRegistrationCode } from "@/lib/auth/email-verification";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";
import { recordUserIpFromRequest } from "@/lib/server/ip-log";
import { sendRegistrationCodeSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const body = sendRegistrationCodeSchema.parse(await parseJsonBody(request));
    await requireTurnstile("register", body.turnstileToken);
    await sendRegistrationCode(body.email, body.inviteCode);
    await recordUserIpFromRequest(request, {
      email: body.email.trim().toLowerCase(),
      action: "send_code",
    });
    return jsonOk({ message: "验证码已发送，请检查 QQ 邮箱" });
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
