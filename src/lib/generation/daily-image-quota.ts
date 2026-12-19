import "server-only";

import type { Prisma } from "@prisma/client";
import { ApiRateLimitError } from "@/lib/api-errors";
import { buildCheckInDateKey } from "@/lib/benefits/check-in";
import { db } from "@/lib/db";
import { expireDirectImageJobs } from "@/lib/generation/direct-image-expiry";
import { DAILY_IMAGE_LIMIT } from "@/lib/generation/daily-image-policy";

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE_IMAGE_JOBS = 2;

export function beijingDayStart(now = new Date()) {
  return new Date(Math.floor((now.getTime() + BEIJING_OFFSET_MS) / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS);
}

export class DailyImageLimitError extends ApiRateLimitError {
  constructor(checkedIn: boolean) {
    super(checkedIn ? "生图次数不足，明日签到可再领 50 次" : "生图次数不足，今日签到可领 50 次");
  }
}

export type ImageQuotaSummary = {
  dateKey: string;
  checkedIn: boolean;
  dailyRemaining: number;
  permanentRemaining: number;
};

type ImageQuotaSnapshot = ImageQuotaSummary & { active: number };
type QueryClient = Pick<Prisma.TransactionClient, "$queryRaw" | "generationJob">;

async function readImageQuota(tx: QueryClient, userId: string, now: Date, checkExpiry = true): Promise<ImageQuotaSnapshot> {
  const dateKey = buildCheckInDateKey(now);
  const dayStart = beijingDayStart(now);
  const [row] = await tx.$queryRaw<Array<{
    checkedIn: boolean; dailyUsed: number; permanentRemaining: number; active: number; expiredDirect: boolean;
  }>>`
    WITH reservations AS (
      SELECT "dateKey", "dailyCount", "permanentCount", "expiresAt"
      FROM "ImageQuotaReservation"
      WHERE "userId" = ${userId} AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
    ), legacy_holds AS (
      SELECT h.count, h."createdAt" FROM "ImageQuotaHold" h
      WHERE h."userId" = ${userId} AND h."expiresAt" > ${now}
        AND NOT EXISTS (SELECT 1 FROM "GenerationJob" j WHERE j.id = h."jobId")
        AND NOT EXISTS (SELECT 1 FROM "ImageQuotaReservation" q WHERE q."jobId" = h."jobId")
    )
    SELECT
      EXISTS (SELECT 1 FROM "GenerationJob" j WHERE j."userId" = ${userId}
        AND j.status IN ('PENDING', 'PROCESSING') AND j."localDeliveryExpiresAt" <= ${now}) AS "expiredDirect",
      EXISTS (SELECT 1 FROM "CheckInRecord" WHERE "userId" = ${userId} AND "dateKey" = ${dateKey}) AS "checkedIn",
      (COALESCE((SELECT SUM("dailyCount") FROM reservations WHERE "dateKey" = ${dateKey}), 0)
      + COALESCE((SELECT SUM(h.count) FROM legacy_holds h WHERE h."createdAt" >= ${dayStart}), 0)
      + COALESCE((SELECT SUM(CASE WHEN j."generationType" = 'TEXT_TO_IMAGE' THEN j.count ELSE 1 END)
        FROM "GenerationJob" j WHERE j."userId" = ${userId} AND j."createdAt" >= ${dayStart}
          AND j.status <> 'FAILED' AND j."generationType" IN ('TEXT_TO_IMAGE', 'IMAGE_TO_IMAGE')
          AND NOT EXISTS (SELECT 1 FROM "ImageQuotaReservation" q WHERE q."jobId" = j.id)), 0))::int AS "dailyUsed",
      (COALESCE((SELECT SUM(amount) FROM "ImageQuotaGrant" WHERE "userId" = ${userId}), 0)
        - COALESCE((SELECT SUM("permanentCount") FROM reservations), 0))::float8 AS "permanentRemaining",
      ((SELECT COUNT(*) FROM "GenerationJob" j
        WHERE j."userId" = ${userId} AND j.status IN ('PENDING', 'PROCESSING')
          AND j."generationType" IN ('TEXT_TO_IMAGE', 'IMAGE_TO_IMAGE'))
      + (SELECT COUNT(*) FROM reservations WHERE "expiresAt" IS NOT NULL)
      + (SELECT COUNT(*) FROM legacy_holds))::int AS active
  `;
  // Read the settled totals once, including when the relay completed concurrently.
  if (checkExpiry && row.expiredDirect) {
    await expireDirectImageJobs(tx, { userId }, now);
    return readImageQuota(tx, userId, now, false);
  }
  return {
    dateKey,
    checkedIn: row.checkedIn,
    dailyRemaining: row.checkedIn ? Math.max(0, DAILY_IMAGE_LIMIT - row.dailyUsed) : 0,
    permanentRemaining: Math.max(0, row.permanentRemaining),
    active: row.active,
  };
}

export async function getImageQuota(userId: string, now = new Date()): Promise<ImageQuotaSummary> {
  const { dateKey, checkedIn, dailyRemaining, permanentRemaining } = await readImageQuota(db, userId, now);
  return { dateKey, checkedIn, dailyRemaining, permanentRemaining };
}

/** Reserve in the same transaction that creates the job or the gateway hold. */
export async function reserveImageQuota(
  tx: Prisma.TransactionClient,
  userId: string,
  count: number,
  jobId: string,
  { expiresAt = null, now = new Date(), apiKeyId }: { expiresAt?: Date | null; now?: Date; apiKeyId?: string } = {},
) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  const quota = await readImageQuota(tx, userId, now);
  if (quota.active >= MAX_ACTIVE_IMAGE_JOBS) {
    throw new ApiRateLimitError("同时最多有 2 个生图任务，请等待其中一个完成后再试");
  }
  const dailyCount = Math.min(count, quota.dailyRemaining);
  const permanentCount = count - dailyCount;
  if (permanentCount > quota.permanentRemaining) {
    throw new DailyImageLimitError(quota.checkedIn);
  }
  await tx.imageQuotaReservation.create({
    data: { jobId, userId, dateKey: quota.dateKey, dailyCount, permanentCount, expiresAt, apiKeyId: apiKeyId ?? null, createdAt: now },
  });
}

/** Keep an expired reservation so a delayed gateway request cannot attach to it. */
export async function releaseGatewayImageQuota(userId: string, jobId: string) {
  await db.imageQuotaReservation.updateMany({
    where: { userId, jobId, expiresAt: { not: null } },
    data: { expiresAt: new Date(0) },
  });
}
