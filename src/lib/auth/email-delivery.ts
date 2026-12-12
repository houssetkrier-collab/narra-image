import "server-only";

import { getEnv } from "@/lib/env";

export const EMAIL_RATE_LIMIT_LOCK_ID = 730119112;

export function isEmailDeliveryConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.RESEND_API_KEY && env.RESEND_FROM);
}

export async function sendBrevoEmail(input: {
  to: string;
  subject: string;
  textContent: string;
}): Promise<void> {
  const env = getEnv();
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": env.RESEND_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      sender: { name: "画图站", email: env.RESEND_FROM },
      to: [{ email: input.to }],
      subject: input.subject,
      textContent: input.textContent,
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new Error("发信服务返回错误");
  }
}
