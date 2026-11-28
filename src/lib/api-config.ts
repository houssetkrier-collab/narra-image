import "server-only";

import type { ApiConfig, Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { ApiRateLimitError } from "@/lib/api-errors";

const API_CONFIG_SCOPE = "default";

export async function getApiConfig() {
  return db.apiConfig.upsert({
    where: { scope: API_CONFIG_SCOPE },
    update: {},
    create: { scope: API_CONFIG_SCOPE },
  });
}

export function serializeApiConfig(config: Awaited<ReturnType<typeof getApiConfig>>) {
  return {
    isEnabled: config.isEnabled,
    requestsPerDay: config.requestsPerDay,
    requestsPerMinute: config.requestsPerMinute,
    updatedAt: config.updatedAt.toISOString(),
  };
}

export async function updateApiConfig(input: {
  isEnabled?: boolean;
  requestsPerDay?: number;
  requestsPerMinute?: number;
}) {
  await getApiConfig();
  return db.apiConfig.update({
    where: { scope: API_CONFIG_SCOPE },
    data: input,
  });
}

export type UserApiLimits = {
  requestsPerMinute: number | null;
  requestsPerDay: number | null;
};

export async function getEnabledApiConfig() {
  const config = await getApiConfig();
  if (!config.isEnabled) {
    throw new ApiRateLimitError("站点 API 当前已关闭");
  }
  return config;
}

/** Called after reserving image quota in the same transaction, with the user locked. */
export async function assertApiRateLimit(
  tx: Prisma.TransactionClient,
  config: Pick<ApiConfig, "requestsPerMinute" | "requestsPerDay">,
  { apiKeyId, userId, jobId, now = new Date() }: { apiKeyId: string; userId: string; jobId: string; now?: Date },
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { apiRequestsPerMinute: true, apiRequestsPerDay: true },
  });
  const minuteStart = new Date(now.getTime() - 60_000);
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const earliest = minuteStart < dayStart ? minuteStart : dayStart;
  const sharedMinute = user.apiRequestsPerMinute !== null;
  const sharedDay = user.apiRequestsPerDay !== null;

  // API reservations already attached to jobs count once. Expired holds
  // never forwarded to the worker are excluded, and Web jobs have no API key.
  const [usage] = await tx.$queryRaw<[{ minute: number; day: number }]>`
    WITH calls AS (
      SELECT j."apiKeyId", j."createdAt"
      FROM "GenerationJob" j
      WHERE j."userId" = ${userId} AND j."clientSource" = 'API' AND j."createdAt" >= ${earliest}
        AND NOT EXISTS (
          SELECT 1 FROM "ImageQuotaReservation" q
          WHERE q."jobId" = j.id AND q."apiKeyId" IS NOT NULL
        )
      UNION ALL
      SELECT q."apiKeyId", q."createdAt"
      FROM "ImageQuotaReservation" q
      WHERE q."userId" = ${userId} AND q."jobId" <> ${jobId} AND q."apiKeyId" IS NOT NULL
        AND q."createdAt" >= ${earliest} AND (q."expiresAt" IS NULL OR q."expiresAt" > ${now})
    )
    SELECT
      COUNT(*) FILTER (WHERE "createdAt" >= ${minuteStart} AND (${sharedMinute} OR "apiKeyId" = ${apiKeyId}))::int AS minute,
      COUNT(*) FILTER (WHERE "createdAt" >= ${dayStart} AND (${sharedDay} OR "apiKeyId" = ${apiKeyId}))::int AS day
    FROM calls
  `;

  const minuteLimit = user.apiRequestsPerMinute ?? config.requestsPerMinute;
  const dayLimit = user.apiRequestsPerDay ?? config.requestsPerDay;
  if (usage.minute >= minuteLimit) {
    const scope = sharedMinute ? "此账号的所有 API Key 合计" : "每个 API Key";
    throw new ApiRateLimitError("请求过于频繁：" + scope + "每分钟最多 " + minuteLimit + " 次");
  }
  if (usage.day >= dayLimit) {
    const scope = sharedDay ? "此账号的所有 API Key 合计" : "每个 API Key";
    throw new ApiRateLimitError("今日 API 调用已达上限：" + scope + "每天最多 " + dayLimit + " 次");
  }
}
