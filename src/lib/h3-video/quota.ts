import "server-only";

import type { Prisma } from "@prisma/client";
import { ApiRateLimitError } from "@/lib/api-errors";
import { buildCheckInDateKey } from "@/lib/benefits/check-in";
import { db } from "@/lib/db";
import type { VideoQuotaSummary } from "./catalog";
import { getH3VideoConfig } from "./config";

const ACTIVE_STATUSES = ["submitting", "pending", "running", "persisting"] as const;

export class VideoQuotaExceededError extends ApiRateLimitError {
  constructor(
    dailyLimit: number,
    options: { siteDailyLimit?: number; siteDailyRemaining?: number | null } = {},
  ) {
    const siteDailyLimit = Math.max(0, options.siteDailyLimit ?? 0);
    const sitePoolExhausted =
      siteDailyLimit > 0 && (options.siteDailyRemaining ?? 0) <= 0;
    super(
      sitePoolExhausted
        ? `今日全站免费视频额度（${siteDailyLimit} 次）已抢完，北京时间次日 00:00 刷新，或联系管理员补充永久次数`
        : dailyLimit > 0
          ? `视频次数不足（每人每日免费 ${dailyLimit} 次已用完且无剩余永久次数），请明日再试或联系管理员补充`
          : "暂无可用视频次数，请联系管理员发放视频额度",
    );
  }
}

type QueryClient = Pick<Prisma.TransactionClient, "$queryRaw">;

export async function getTodaySiteDailyVideoUsed(
  tx: QueryClient = db,
  now = new Date(),
): Promise<number> {
  const dateKey = buildCheckInDateKey(now);
  const [row] = await tx.$queryRaw<Array<{ siteDailyUsed: number }>>`
    SELECT
      COALESCE(SUM("dailyCount"), 0)::int AS "siteDailyUsed"
    FROM "VideoQuotaReservation"
    WHERE "dateKey" = ${dateKey}
      AND "releasedAt" IS NULL
  `;
  return Math.max(0, row?.siteDailyUsed ?? 0);
}

export async function readVideoQuota(
  tx: QueryClient,
  userId: string,
  limits: { siteDailyLimit?: number; dailyLimitPerUser: number; maxActivePerUser: number },
  now = new Date(),
  options: { excludeJobId?: string } = {},
): Promise<VideoQuotaSummary> {
  const dateKey = buildCheckInDateKey(now);
  const excludeJobId = options.excludeJobId ?? null;
  const [row] = await tx.$queryRaw<
    Array<{
      dailyUsed: number;
      siteDailyUsed?: number;
      permanentGranted: number;
      permanentUsed: number;
      activeCount: number;
    }>
  >`
    SELECT
      COALESCE((
        SELECT SUM("dailyCount")
        FROM "VideoQuotaReservation"
        WHERE "userId" = ${userId}
          AND "dateKey" = ${dateKey}
          AND "releasedAt" IS NULL
      ), 0)::int AS "dailyUsed",
      COALESCE((
        SELECT SUM("dailyCount")
        FROM "VideoQuotaReservation"
        WHERE "dateKey" = ${dateKey}
          AND "releasedAt" IS NULL
      ), 0)::int AS "siteDailyUsed",
      COALESCE((
        SELECT SUM(amount)
        FROM "VideoQuotaGrant"
        WHERE "userId" = ${userId}
      ), 0)::int AS "permanentGranted",
      COALESCE((
        SELECT SUM("permanentCount")
        FROM "VideoQuotaReservation"
        WHERE "userId" = ${userId}
          AND "releasedAt" IS NULL
      ), 0)::int AS "permanentUsed",
      (
        SELECT COUNT(*)
        FROM "H3VideoJob"
        WHERE "userId" = ${userId}
          AND status IN ('submitting', 'pending', 'running', 'persisting')
          AND (${excludeJobId}::text IS NULL OR id <> ${excludeJobId})
      )::int AS "activeCount"
  `;

  const siteDailyLimit = Math.max(0, limits.siteDailyLimit ?? 0);
  const siteDailyUsed = Math.max(0, row?.siteDailyUsed ?? 0);
  const siteDailyRemaining =
    siteDailyLimit > 0 ? Math.max(0, siteDailyLimit - siteDailyUsed) : null;

  const dailyLimit = Math.max(0, limits.dailyLimitPerUser);
  const dailyUsed = Math.max(0, row?.dailyUsed ?? 0);
  const userDailyRemaining = dailyLimit > 0 ? Math.max(0, dailyLimit - dailyUsed) : null;

  // Scheme A: siteDailyLimit > 0 enables a shared first-come-first-served free pool.
  // If dailyLimitPerUser > 0 as well, it caps how much any single user can draw from the pool;
  // if dailyLimitPerUser === 0 while siteDailyLimit > 0, users share the pool without a per-user cap.
  let dailyRemaining: number;
  if (siteDailyRemaining !== null && userDailyRemaining !== null) {
    dailyRemaining = Math.min(siteDailyRemaining, userDailyRemaining);
  } else if (siteDailyRemaining !== null) {
    dailyRemaining = siteDailyRemaining;
  } else if (userDailyRemaining !== null) {
    dailyRemaining = userDailyRemaining;
  } else {
    dailyRemaining = 0;
  }

  const permanentRemaining = Math.max(
    0,
    (row?.permanentGranted ?? 0) - (row?.permanentUsed ?? 0),
  );
  const activeCount = Math.max(0, row?.activeCount ?? 0);

  return {
    dateKey,
    dailyLimit,
    dailyUsed,
    dailyRemaining,
    siteDailyLimit,
    siteDailyUsed,
    siteDailyRemaining,
    permanentRemaining,
    totalRemaining: dailyRemaining + permanentRemaining,
    activeCount,
    maxActive: Math.max(1, limits.maxActivePerUser),
  };
}

export async function getVideoQuota(userId: string, now = new Date()): Promise<VideoQuotaSummary> {
  const cfg = await getH3VideoConfig();
  return readVideoQuota(
    db,
    userId,
    {
      siteDailyLimit: cfg.siteDailyLimit,
      dailyLimitPerUser: cfg.dailyLimitPerUser,
      maxActivePerUser: cfg.maxActivePerUser,
    },
    now,
  );
}

export async function reserveVideoQuota(
  tx: Prisma.TransactionClient,
  userId: string,
  jobId: string,
  limits: { siteDailyLimit?: number; dailyLimitPerUser: number; maxActivePerUser: number },
  now = new Date(),
): Promise<VideoQuotaSummary> {
  const siteDailyLimit = Math.max(0, limits.siteDailyLimit ?? 0);
  if (siteDailyLimit > 0) {
    // Fixed lock order: site daily advisory lock BEFORE per-user row lock prevents deadlocks
    // while serializing concurrent claims against the shared daily pool.
    const lockKey = `h3_video_site_daily:${buildCheckInDateKey(now)}`;
    await tx.$queryRaw`
      SELECT 1 AS locked
      FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))
    `;
  }
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  const quota = await readVideoQuota(tx, userId, limits, now, { excludeJobId: jobId });

  if (quota.activeCount >= quota.maxActive) {
    throw new ApiRateLimitError(
      `同时最多进行 ${quota.maxActive} 个视频任务，请等待当前任务完成后再提交`,
    );
  }

  let dailyCount = 0;
  let permanentCount = 0;
  if (quota.dailyRemaining >= 1) {
    dailyCount = 1;
  } else if (quota.permanentRemaining >= 1) {
    permanentCount = 1;
  } else {
    throw new VideoQuotaExceededError(quota.dailyLimit, {
      siteDailyLimit: quota.siteDailyLimit,
      siteDailyRemaining: quota.siteDailyRemaining,
    });
  }

  await tx.videoQuotaReservation.create({
    data: {
      jobId,
      userId,
      dateKey: quota.dateKey,
      dailyCount,
      permanentCount,
      createdAt: now,
    },
  });

  return {
    ...quota,
    dailyUsed: quota.dailyUsed + dailyCount,
    dailyRemaining: Math.max(0, quota.dailyRemaining - dailyCount),
    siteDailyUsed: quota.siteDailyUsed + dailyCount,
    siteDailyRemaining:
      quota.siteDailyRemaining !== null
        ? Math.max(0, quota.siteDailyRemaining - dailyCount)
        : null,
    permanentRemaining: Math.max(0, quota.permanentRemaining - permanentCount),
    totalRemaining: Math.max(0, quota.totalRemaining - 1),
    activeCount: quota.activeCount + 1,
  };
}

export async function releaseVideoQuotaReservation(
  jobId: string,
  now = new Date(),
  client: Prisma.TransactionClient | typeof db = db,
): Promise<void> {
  await client.videoQuotaReservation.updateMany({
    where: { jobId, releasedAt: null },
    data: { releasedAt: now },
  });
}

export async function grantVideoQuota(input: {
  userId: string;
  adminId: string;
  amount: number;
  requestId: string;
  note?: string | null;
}): Promise<{ status: "ok" | "missing" | "conflict" | "insufficient"; quota?: VideoQuotaSummary; remaining?: number }> {
  const result = await db.$transaction(async (tx) => {
    const [user] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "User" WHERE id = ${input.userId} FOR UPDATE
    `;
    if (!user) return { status: "missing" as const };

    const existing = await tx.videoQuotaGrant.findUnique({ where: { id: input.requestId } });
    if (existing) {
      return existing.userId === input.userId &&
        existing.adminId === input.adminId &&
        existing.amount === input.amount
        ? { status: "ok" as const }
        : { status: "conflict" as const };
    }

    if (input.amount < 0) {
      const current = await readVideoQuota(tx, input.userId, {
        dailyLimitPerUser: 0,
        maxActivePerUser: 1,
      });
      if (Math.abs(input.amount) > current.permanentRemaining) {
        return {
          status: "insufficient" as const,
          remaining: current.permanentRemaining,
        };
      }
    }

    const created = await tx.videoQuotaGrant.createMany({
      data: {
        id: input.requestId,
        userId: input.userId,
        adminId: input.adminId,
        amount: input.amount,
        note: input.note?.trim() || null,
      },
      skipDuplicates: true,
    });
    if (created.count === 1) return { status: "ok" as const };

    const raced = await tx.videoQuotaGrant.findUnique({ where: { id: input.requestId } });
    return raced?.userId === input.userId &&
      raced.adminId === input.adminId &&
      raced.amount === input.amount
      ? { status: "ok" as const }
      : { status: "conflict" as const };
  });

  if (result.status !== "ok") return result;
  return { status: "ok", quota: await getVideoQuota(input.userId) };
}

export { ACTIVE_STATUSES };
