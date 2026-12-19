import "server-only";

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { classifyGenerationFailure } from "./classifier";
import {
  RiskEnforcementError, type RiskEvaluationSummary, type RiskPolicy, type RiskSweepResult,
} from "./contracts";
import { getRiskPolicy } from "./policy";

export async function assertUserGenerationAllowed(userId: string, now = new Date()): Promise<void> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { bannedAt: true } });
  if (user?.bannedAt != null) {
    throw new RiskEnforcementError({ code: "USER_BANNED", status: 403, message: "账号已被封禁，无法发起生成" });
  }
  const state = await db.userRiskState?.findUnique({
    where: { userId }, select: { cooldownUntil: true, cooldownReason: true },
  });
  if (state?.cooldownUntil && state.cooldownUntil > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((state.cooldownUntil.getTime() - now.getTime()) / 1000));
    const remainMin = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    throw new RiskEnforcementError({
      code: "USER_RISK_COOLDOWN", status: 429, retryAfterSeconds,
      cooldownUntil: state.cooldownUntil.toISOString(),
      message: `账号处于风控冷却期，请在 ${remainMin} 分钟后重试${state.cooldownReason ? `（${state.cooldownReason}）` : ""}`,
    });
  }
}

export async function recordModerationRiskEvent(input: {
  userId: string; reason?: string; sourceJobId?: string; metadata?: Prisma.InputJsonValue;
}): Promise<void> {
  // Moderation remains authoritative even if the audit store is unavailable.
  try {
    await db.riskEvent.createMany({
      data: [{ ...input, reason: input.reason ?? "生成内容被前置审核拦截", kind: "MODERATION_BLOCK", severity: "WARN", actionTaken: "WARN" }],
      skipDuplicates: true,
    });
  } catch { /* Audit failures must never turn a blocked prompt into an allowed prompt. */ }
}

type RiskJob = { id: string; status: string; errorMessage: string | null };

export function countRiskJobs(jobs: RiskJob[], policy: RiskPolicy) {
  const nsfwJobs: Array<RiskJob & { matchedKeywords: string[] }> = [];
  let infraFailedCount = 0;
  let actionableFailedCount = 0;
  for (const job of jobs) {
    if (job.status !== "FAILED") continue;
    const classification = classifyGenerationFailure(job.errorMessage, policy.customGuardrailKeywords);
    if (classification.category === "infra_transient") { infraFailedCount++; continue; }
    actionableFailedCount++;
    if (classification.category === "nsfw_guardrail") nsfwJobs.push({ ...job, matchedKeywords: classification.matchedKeywords });
  }
  const actionableJobCount = jobs.length - infraFailedCount;
  return {
    nsfwJobs, nsfwRejectCount: nsfwJobs.length, infraFailedCount, actionableFailedCount,
    actionableJobCount, failureRate: actionableJobCount ? actionableFailedCount / actionableJobCount : 0,
  };
}

export function riskWindowStart(now: Date, policy: RiskPolicy, strikeResetAt?: Date | null): Date {
  return new Date(Math.max(now.getTime() - policy.windowHours * 3_600_000, strikeResetAt?.getTime() ?? 0));
}

export async function evaluateUserRisk(
  userId: string, options: { now?: Date; policy?: RiskPolicy } = {},
): Promise<RiskEvaluationSummary> {
  const now = options.now ?? new Date();
  const policy = options.policy ?? await getRiskPolicy();
  return db.$transaction(async (tx) => {
    // Admin actions take the same lock: an evaluation cannot overwrite a concurrent unban/reset.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true, bannedAt: true } });
    const state = await tx.userRiskState.findUnique({ where: { userId } });
    const effectiveSince = riskWindowStart(now, policy, state?.strikeResetAt);
    const jobs = await tx.generationJob.findMany({
      where: { userId, createdAt: { gt: effectiveSince, lte: now } },
      select: { id: true, status: true, errorMessage: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const moderationBlockCount = await tx.contentReview.count({ where: { userId, createdAt: { gt: effectiveSince, lte: now } } });
    const { nsfwJobs, ...counts } = countRiskJobs(jobs, policy);
    if (nsfwJobs.length) {
      await tx.riskEvent.createMany({
        data: nsfwJobs.map((job) => ({
          userId, kind: "UPSTREAM_NSFW_REJECT", severity: "WARN", actionTaken: "NONE",
          sourceJobId: job.id, reason: "上游拒绝了涉及色情或裸露的生成请求",
          metadata: { matchedKeywords: job.matchedKeywords }, createdAt: now,
        })), skipDuplicates: true,
      });
    }
    // NSFW severity dominates; moderation blocks add a bounded warning contribution.
    const riskScore = Math.min(100, Math.max(0, Math.round(
      counts.nsfwRejectCount / policy.nsfwBanThreshold * 100 +
      (counts.actionableFailedCount >= policy.failRateMinJobs ? counts.failureRate * 30 : 0) +
      Math.min(20, moderationBlockCount * 5),
    )));
    await tx.userRiskState.upsert({ where: { userId }, create: { userId, riskScore, lastEvaluatedAt: now }, update: { riskScore, lastEvaluatedAt: now } });
    const summary: RiskEvaluationSummary = {
      userId, effectiveSince: effectiveSince.toISOString(), ...counts, moderationBlockCount, riskScore,
      skippedReason: !policy.isEnabled ? "disabled" : user.role === "ADMIN" ? "admin" : state?.exempt ? "exempt" : user.bannedAt ? "already_banned" : null,
      decision: "NONE", applied: false, reason: null,
    };
    if (summary.skippedReason) return summary;

    let minutes = policy.nsfwCooldownMinutes;
    let signalKind = "UPSTREAM_NSFW_REJECT";
    if (counts.nsfwRejectCount >= policy.nsfwBanThreshold) {
      summary.decision = "BAN";
      summary.reason = "上游涉黄拒稿次数达到封禁阈值";
    } else if (counts.nsfwRejectCount >= policy.nsfwCooldownThreshold) {
      summary.decision = "COOLDOWN";
      summary.reason = "上游涉黄拒稿次数达到冷却阈值";
    } else if (counts.actionableFailedCount >= policy.failRateMinJobs && counts.failureRate >= policy.failRateThreshold) {
      summary.decision = "COOLDOWN";
      summary.reason = "有效生成失败次数及失败率达到冷却阈值";
      minutes = policy.failRateCooldownMinutes;
      signalKind = "HIGH_FAILURE_RATE";
    } else if (counts.nsfwRejectCount >= policy.nsfwWarnThreshold) {
      summary.decision = "WARN";
      summary.reason = "上游涉黄拒稿次数达到预警阈值";
    }
    if (summary.decision === "NONE") return summary;

    // A stable evidence key prevents duplicate sweeps (including after cooldown expiry)
    // from punishing the same set of failures again. A reset creates a new evidence epoch.
    const evidence = signalKind === "HIGH_FAILURE_RATE" ? jobs.filter((job) => job.status === "FAILED" &&
      classifyGenerationFailure(job.errorMessage, policy.customGuardrailKeywords).category !== "infra_transient") : nsfwJobs;
    const sourceJobId = `risk:${signalKind}:${state?.strikeResetAt?.toISOString() ?? "initial"}:${evidence[0]?.id}`;
    const metadata = { ...counts, moderationBlockCount, riskScore, decision: summary.decision, autoActionEnabled: policy.autoActionEnabled };
    if (!policy.autoActionEnabled || summary.decision === "WARN") {
      await tx.riskEvent.createMany({
        data: [{ userId, kind: signalKind, severity: "WARN", actionTaken: "WARN", reason: summary.reason!,
          sourceJobId: `warn:${summary.decision}:${sourceJobId}`, metadata, createdAt: now }], skipDuplicates: true,
      });
      return summary;
    }
    if (summary.decision === "BAN") {
      await tx.user.update({ where: { id: userId }, data: { bannedAt: now } });
      await tx.userRiskState.update({ where: { userId }, data: {
        banSource: "AUTO_RISK", banReason: summary.reason, cooldownUntil: null, cooldownReason: null,
      } });
      await tx.riskEvent.create({ data: {
        userId, kind: "AUTO_BAN", severity: "CRITICAL", actionTaken: "BAN", reason: summary.reason!, sourceJobId, metadata, createdAt: now,
      } });
      summary.applied = true;
    } else {
      const cooldownUntil = new Date(now.getTime() + minutes * 60_000);
      if (state?.cooldownUntil && state.cooldownUntil > now &&
        (state.cooldownReason === summary.reason || state.cooldownUntil >= cooldownUntil)) return summary;
      const inserted = await tx.riskEvent.createMany({
        data: [{ userId, kind: "AUTO_COOLDOWN", severity: "HIGH", actionTaken: "COOLDOWN", reason: summary.reason!, sourceJobId,
          metadata: { ...metadata, cooldownUntil: cooldownUntil.toISOString() }, createdAt: now }], skipDuplicates: true,
      });
      if (inserted.count) {
        await tx.userRiskState.update({ where: { userId }, data: { cooldownUntil, cooldownReason: summary.reason } });
        summary.applied = true;
      }
    }
    return summary;
  });
}

export async function runRiskSweep(options: { now?: Date } = {}): Promise<RiskSweepResult> {
  const now = options.now ?? new Date();
  const policy = await getRiskPolicy();
  const since = new Date(now.getTime() - policy.windowHours * 3_600_000);
  const jobs = await db.generationJob.findMany({ where: { status: "FAILED", createdAt: { gt: since, lte: now } }, select: { userId: true }, distinct: ["userId"] });
  const reviews = await db.contentReview.findMany({ where: { createdAt: { gt: since, lte: now } }, select: { userId: true }, distinct: ["userId"] });
  const outcomes: RiskEvaluationSummary[] = [];
  for (const userId of new Set([...jobs, ...reviews].map((row) => row.userId))) {
    outcomes.push(await evaluateUserRisk(userId, { now, policy }));
  }
  let sharedIpAlerts = 0;
  let clusters: Array<{ ip: string; userIds: string[] }> = [];
  try {
    clusters = await db.$queryRaw<Array<{ ip: string; userIds: string[] }>>`
      SELECT l.ip, array_agg(DISTINCT u.id) AS "userIds"
      FROM "UserIpLog" l
      JOIN "User" u ON u.id = l."userId" OR (l."userId" IS NULL AND lower(u.email) = lower(l.email))
      WHERE l."createdAt" > ${since} AND l."createdAt" <= ${now}
        AND u."bannedAt" IS NULL AND u.role <> 'ADMIN' AND l.ip <> 'unknown' AND l.ip <> ''
      GROUP BY l.ip HAVING count(DISTINCT u.id) >= ${policy.sharedIpAlertThreshold}
    `;
  } catch { /* UserIpLog is optional on installations that have not enabled IP auditing. */ }
  const dateBucket = Math.floor(now.getTime() / (policy.windowHours * 3_600_000));
  for (const cluster of clusters) {
    const result = await db.riskEvent.createMany({
      data: cluster.userIds.map((userId) => ({
        userId, kind: "SHARED_IP_CLUSTER", severity: "WARN", actionTaken: "WARN",
        reason: "同一 IP 存在多个活跃账号，仅告警", sourceJobId: `shared_ip:${cluster.ip}:${dateBucket}`,
        metadata: { ip: cluster.ip, accountCount: cluster.userIds.length }, createdAt: now,
      })), skipDuplicates: true,
    });
    if (result.count) sharedIpAlerts++;
  }
  return {
    sweptAt: now.toISOString(), policyEnabled: policy.isEnabled, autoActionEnabled: policy.autoActionEnabled,
    evaluatedUsers: outcomes.length, warnedUsers: outcomes.filter((row) => row.decision === "WARN").length,
    cooledDownUsers: outcomes.filter((row) => row.decision === "COOLDOWN" && row.applied).length,
    bannedUsers: outcomes.filter((row) => row.decision === "BAN" && row.applied).length, sharedIpAlerts, outcomes,
  };
}
