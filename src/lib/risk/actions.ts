import "server-only";

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { countRiskJobs, riskWindowStart } from "./engine";
import { getRiskPolicy } from "./policy";
import { BAN_SOURCES, type RiskOverviewResponse } from "./contracts";

type AdminAction = { userId: string; adminId: string; reason?: string };

async function mutateUserRisk(
  input: AdminAction,
  kind: string,
  actionTaken: string,
  data: (now: Date) => Omit<Prisma.UserRiskStateUncheckedCreateInput, "userId">,
  banned?: boolean,
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: input.userId }, select: { id: true, bannedAt: true } });
    if (!user) throw Object.assign(new Error("用户不存在"), { status: 404 });
    const now = new Date();
    const changes = data(now);
    const updated = banned === undefined ? user : await tx.user.update({
      where: { id: input.userId }, data: { bannedAt: banned ? now : null }, select: { id: true, bannedAt: true },
    });
    await tx.userRiskState.upsert({ where: { userId: input.userId }, create: { userId: input.userId, ...changes }, update: changes });
    await tx.riskEvent.create({ data: {
      userId: input.userId, actorId: input.adminId, kind, actionTaken,
      severity: banned ? "HIGH" : "INFO", reason: input.reason?.trim() || kind, createdAt: now,
    } });
    return { id: updated.id, banned: updated.bannedAt !== null };
  });
}

export async function adminSetUserBan(input: AdminAction & { banned: boolean }) {
  if (input.banned && input.userId === input.adminId) throw new Error("不能封禁自己");
  return mutateUserRisk(input, input.banned ? "ADMIN_BAN" : "ADMIN_UNBAN", input.banned ? "BAN" : "UNBAN", (now) => input.banned ? {
    banSource: "ADMIN_MANUAL", banReason: input.reason?.trim() || "管理员手动封禁", cooldownUntil: null, cooldownReason: null,
  } : {
    strikeResetAt: now, cooldownUntil: null, cooldownReason: null, banSource: null, banReason: null, riskScore: 0,
  }, input.banned);
}

export async function adminClearCooldown(input: AdminAction & { resetStrikes?: boolean }) {
  return mutateUserRisk(input, "ADMIN_CLEAR_COOLDOWN", "CLEAR_COOLDOWN", (now) => ({
    cooldownUntil: null, cooldownReason: null,
    ...(input.resetStrikes !== false ? { strikeResetAt: now, riskScore: 0 } : {}),
  }));
}

export async function adminResetUserStrikes(input: AdminAction) {
  return mutateUserRisk(input, "ADMIN_RESET_STRIKES", "RESET_STRIKES", (now) => ({ strikeResetAt: now, riskScore: 0 }));
}

export async function adminSetUserExempt(input: AdminAction & { exempt: boolean }) {
  return mutateUserRisk(input, input.exempt ? "ADMIN_EXEMPT_ON" : "ADMIN_EXEMPT_OFF", "EXEMPT", (now) => ({
    exempt: input.exempt, exemptReason: input.exempt ? input.reason?.trim() || null : null,
    exemptById: input.exempt ? input.adminId : null, exemptAt: input.exempt ? now : null,
    ...(input.exempt ? { cooldownUntil: null, cooldownReason: null } : {}),
  }));
}

export async function getRiskOverview(params: { filter?: string; kind?: string; q?: string; limit?: number } = {}): Promise<RiskOverviewResponse> {
  const policy = await getRiskPolicy();
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const windowStart = riskWindowStart(now, policy);
  const limit = Math.max(1, Math.min(200, Math.floor(Number.isFinite(params.limit) ? params.limit! : 50)));
  const q = params.q?.trim();
  const search: Prisma.UserWhereInput = q ? { OR: [
    { email: { contains: q, mode: "insensitive" } }, { nickname: { contains: q, mode: "insensitive" } },
    { id: q }, ...(/^\d{1,9}$/.test(q) ? [{ userNo: Number(q) }] : []),
  ] } : {};
  const filters: Record<string, Prisma.UserWhereInput> = {
    banned: { bannedAt: { not: null } },
    auto_banned: { bannedAt: { not: null }, riskState: { is: { banSource: "AUTO_RISK" } } },
    cooldown: { riskState: { is: { cooldownUntil: { gt: now } } } },
    exempt: { riskState: { is: { exempt: true } } },
    risky: { riskState: { is: { riskScore: { gt: 0 } } } },
  };
  const defaultScope: Prisma.UserWhereInput = q
    ? {}
    : {
        OR: [
          { bannedAt: { not: null } },
          {
            riskState: {
              is: {
                OR: [
                  { exempt: true },
                  { cooldownUntil: { gt: now } },
                  { riskScore: { gt: 0 } },
                ],
              },
            },
          },
        ],
      };
  const activeFilter = filters[params.filter ?? ""] ?? defaultScope;
  const users = await db.user.findMany({
    where: { AND: [search, activeFilter] }, take: limit,
    orderBy: [{ bannedAt: { sort: "desc", nulls: "last" } }, { userNo: "desc" }],
    select: {
      id: true, userNo: true, email: true, nickname: true, role: true, bannedAt: true, riskState: true,
      generations: { where: { createdAt: { gt: windowStart, lte: now } }, select: { id: true, status: true, errorMessage: true, createdAt: true } },
    },
  });
  const events = await db.riskEvent.findMany({
    where: { ...(params.kind ? { kind: params.kind } : {}), ...(q ? { user: search } : {}) },
    orderBy: { createdAt: "desc" }, take: limit,
    include: { user: { select: { email: true, nickname: true, userNo: true } } },
  });
  const actorIds = [...new Set(events.flatMap((event) => event.actorId ? [event.actorId] : []))];
  const actors = actorIds.length ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } }) : [];
  const actorEmails = new Map(actors.map((actor) => [actor.id, actor.email]));
  const [bannedUsers, autoBannedUsers, activeCooldownUsers, exemptUsers, events24h, autoActions24h, nsfwRejects24h] = await Promise.all([
    db.user.count({ where: { bannedAt: { not: null } } }),
    db.user.count({ where: { bannedAt: { not: null }, riskState: { is: { banSource: "AUTO_RISK" } } } }),
    db.userRiskState.count({ where: { cooldownUntil: { gt: now } } }),
    db.userRiskState.count({ where: { exempt: true } }),
    db.riskEvent.count({ where: { createdAt: { gt: dayAgo, lte: now } } }),
    db.riskEvent.count({ where: { createdAt: { gt: dayAgo, lte: now }, kind: { in: ["AUTO_BAN", "AUTO_COOLDOWN"] } } }),
    db.riskEvent.count({ where: { createdAt: { gt: dayAgo, lte: now }, kind: "UPSTREAM_NSFW_REJECT", actionTaken: "NONE" } }),
  ]);
  return {
    policy, stats: { bannedUsers, autoBannedUsers, activeCooldownUsers, exemptUsers, events24h, autoActions24h, nsfwRejects24h },
    users: users.map((user) => {
      const state = user.riskState;
      const since = riskWindowStart(now, policy, state?.strikeResetAt);
      const counts = countRiskJobs(user.generations.filter((job) => job.createdAt > since), policy);
      return {
        userId: user.id, userNo: user.userNo, email: user.email, nickname: user.nickname, role: user.role,
        banned: user.bannedAt !== null, bannedAt: user.bannedAt?.toISOString() ?? null,
        banSource: BAN_SOURCES.find((source) => source === state?.banSource) ?? null, banReason: state?.banReason ?? null,
        exempt: state?.exempt ?? false, exemptReason: state?.exemptReason ?? null,
        cooldownUntil: state?.cooldownUntil?.toISOString() ?? null, cooldownActive: !!state?.cooldownUntil && state.cooldownUntil > now,
        cooldownReason: state?.cooldownReason ?? null, strikeResetAt: state?.strikeResetAt?.toISOString() ?? null,
        riskScore: state?.riskScore ?? 0, lastEvaluatedAt: state?.lastEvaluatedAt?.toISOString() ?? null,
        windowNsfwRejects: counts.nsfwRejectCount, windowActionableFails: counts.actionableFailedCount, windowActionableJobs: counts.actionableJobCount,
      };
    }).sort((a, b) => {
      const rank = (u: { banned: boolean; cooldownActive: boolean; riskScore: number; exempt: boolean }) =>
        (u.banned ? 4 : 0) + (u.cooldownActive ? 3 : 0) + (u.riskScore > 0 ? 2 : 0) + (u.exempt ? 1 : 0);
      return rank(b) - rank(a) || b.riskScore - a.riskScore || b.userNo - a.userNo;
    }),
    events: events.map(({ user, ...event }) => ({
      ...event, userNo: user.userNo, email: user.email, nickname: user.nickname,
      actorEmail: event.actorId ? actorEmails.get(event.actorId) ?? null : null, createdAt: event.createdAt.toISOString(),
    })),
  };
}
