import crypto from "node:crypto";
import { getAuditToken } from "@/lib/env";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { ensureIpLogTable } from "@/lib/server/ip-log";

function isAuthorized(request: Request): boolean {
  const expected = getAuditToken();
  if (!expected) return false;
  const provided = request.headers.get("x-audit-token")?.trim() ?? "";
  if (!provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Not Found" }, { status: 404 });
  }

  await ensureIpLogTable();

  const url = new URL(request.url);
  const action = (url.searchParams.get("action") || "summary").trim().toLowerCase();

  if (action === "ip") {
    const ip = (url.searchParams.get("ip") || "").trim();
    if (!ip) {
      return NextResponse.json({ error: "missing ip" }, { status: 400 });
    }
    const accounts = await db.$queryRaw<
      Array<{
        userId: string | null;
        userNo: number | null;
        email: string;
        nickname: string;
        bannedAt: string | null;
        jobs: number;
        actions: string;
        hits: number;
        firstSeen: string;
        lastSeen: string;
      }>
    >`
      SELECT
        COALESCE(u.id, l."userId") AS "userId",
        u."userNo"::int AS "userNo",
        COALESCE(u.email, l.email, '') AS email,
        COALESCE(u.nickname, '') AS nickname,
        CASE WHEN u."bannedAt" IS NOT NULL THEN to_char(u."bannedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') ELSE NULL END AS "bannedAt",
        COALESCE((SELECT count(*)::int FROM "GenerationJob" g WHERE g."userId" = u.id), 0) AS jobs,
        string_agg(DISTINCT l.action, ',' ORDER BY l.action) AS actions,
        count(*)::int AS hits,
        to_char(min(l."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') AS "firstSeen",
        to_char(max(l."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') AS "lastSeen"
      FROM "UserIpLog" l
      LEFT JOIN "User" u ON u.id = l."userId" OR (l."userId" IS NULL AND lower(u.email) = lower(l.email))
      WHERE l.ip = ${ip}
      GROUP BY u.id, l."userId", u."userNo", u.email, l.email, u.nickname, u."bannedAt"
      ORDER BY max(l."createdAt") DESC
      LIMIT 50
    `;
    return NextResponse.json({ ok: true, ip, accounts });
  }

  if (action === "user") {
    const q = (url.searchParams.get("q") || "").trim();
    if (!q) {
      return NextResponse.json({ error: "missing q" }, { status: 400 });
    }
    const isSmallInt = /^\d{1,9}$/.test(q);
    const qNo = isSmallInt ? Number.parseInt(q, 10) : -1;
    const likePattern = `%${q}%`;

    const matchedUsers = await db.$queryRaw<
      Array<{
        id: string;
        userNo: number;
        email: string;
        nickname: string;
        role: string;
        credits: number;
        regCst: string;
        bannedAt: string | null;
        jobs: number;
      }>
    >`
      SELECT
        u.id,
        u."userNo"::int AS "userNo",
        u.email,
        COALESCE(u.nickname, '') AS nickname,
        u.role::text AS role,
        u.credits::int AS credits,
        to_char(u."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') AS "regCst",
        CASE WHEN u."bannedAt" IS NOT NULL THEN to_char(u."bannedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') ELSE NULL END AS "bannedAt",
        COALESCE((SELECT count(*)::int FROM "GenerationJob" g WHERE g."userId" = u.id), 0) AS jobs
      FROM "User" u
      WHERE u."userNo" = ${qNo}
         OR lower(u.email) = lower(${q})
         OR u.email ILIKE ${likePattern}
         OR COALESCE(u.nickname, '') ILIKE ${likePattern}
      ORDER BY u."userNo" ASC
      LIMIT 5
    `;

    const details = [];
    for (const u of matchedUsers) {
      const ips = await db.$queryRaw<
        Array<{
          ip: string;
          actions: string;
          hits: number;
          lastSeen: string;
        }>
      >`
        SELECT
          l.ip,
          string_agg(DISTINCT l.action, ',' ORDER BY l.action) AS actions,
          count(*)::int AS hits,
          to_char(max(l."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') AS "lastSeen"
        FROM "UserIpLog" l
        WHERE l."userId" = ${u.id} OR lower(COALESCE(l.email, '')) = lower(${u.email})
        GROUP BY l.ip
        ORDER BY max(l."createdAt") DESC
        LIMIT 20
      `;

      const peers = await db.$queryRaw<
        Array<{
          ip: string;
          userNo: number | null;
          email: string;
          nickname: string;
          bannedAt: string | null;
        }>
      >`
        WITH my_ips AS (
          SELECT DISTINCT ip FROM "UserIpLog"
          WHERE "userId" = ${u.id} OR lower(COALESCE(email, '')) = lower(${u.email})
        )
        SELECT DISTINCT
          l.ip,
          u2."userNo"::int AS "userNo",
          COALESCE(u2.email, l.email, '') AS email,
          COALESCE(u2.nickname, '') AS nickname,
          CASE WHEN u2."bannedAt" IS NOT NULL THEN to_char(u2."bannedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') ELSE NULL END AS "bannedAt"
        FROM "UserIpLog" l
        JOIN my_ips m ON m.ip = l.ip
        LEFT JOIN "User" u2 ON u2.id = l."userId" OR (l."userId" IS NULL AND lower(u2.email) = lower(l.email))
        WHERE COALESCE(u2.id, '') <> ${u.id}
          AND lower(COALESCE(u2.email, l.email, '')) <> lower(${u.email})
        LIMIT 30
      `;

      details.push({ user: u, ips, peers });
    }

    return NextResponse.json({ ok: true, query: q, results: details });
  }

  // Default: summary
  const users = await db.$queryRaw<
    Array<{
      userNo: number;
      email: string;
      nickname: string;
      role: string;
      credits: number;
      regCst: string;
      bannedAt: string | null;
      jobs: number;
      lastIp: string | null;
      ipCount: number;
    }>
  >`
    SELECT
      u."userNo"::int AS "userNo",
      u.email,
      COALESCE(u.nickname, '') AS nickname,
      u.role::text AS role,
      u.credits::int AS credits,
      to_char(u."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') AS "regCst",
      CASE WHEN u."bannedAt" IS NOT NULL THEN to_char(u."bannedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') ELSE NULL END AS "bannedAt",
      COALESCE(j.jobs, 0)::int AS jobs,
      ipinfo."lastIp",
      COALESCE(ipinfo."ipCount", 0)::int AS "ipCount"
    FROM "User" u
    LEFT JOIN (
      SELECT "userId", count(*)::int AS jobs FROM "GenerationJob" GROUP BY 1
    ) j ON j."userId" = u.id
    LEFT JOIN (
      SELECT
        COALESCE(l."userId", u2.id) AS uid,
        (array_agg(l.ip ORDER BY l."createdAt" DESC))[1] AS "lastIp",
        count(DISTINCT l.ip)::int AS "ipCount"
      FROM "UserIpLog" l
      LEFT JOIN "User" u2 ON l."userId" IS NULL AND lower(u2.email) = lower(l.email)
      WHERE COALESCE(l."userId", u2.id) IS NOT NULL
      GROUP BY 1
    ) ipinfo ON ipinfo.uid = u.id
    ORDER BY u."userNo" ASC
  `;

  const sharedIps = await db.$queryRaw<
    Array<{
      ip: string;
      accountCount: number;
      lastSeen: string;
      accounts: Array<{
        userNo: number | null;
        email: string;
        nickname: string;
        bannedAt: string | null;
        jobs: number;
      }>;
    }>
  >`
    WITH per_acct AS (
      SELECT
        l.ip,
        COALESCE(u.id, lower(COALESCE(l.email, ''))) AS acct_key,
        u."userNo"::int AS "userNo",
        COALESCE(u.email, lower(l.email), '') AS email,
        COALESCE(u.nickname, '') AS nickname,
        CASE WHEN u."bannedAt" IS NOT NULL THEN to_char(u."bannedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') ELSE NULL END AS "bannedAt",
        COALESCE((SELECT count(*)::int FROM "GenerationJob" g WHERE g."userId" = u.id), 0) AS jobs,
        max(l."createdAt") AS last_ts
      FROM "UserIpLog" l
      LEFT JOIN "User" u ON u.id = l."userId" OR (l."userId" IS NULL AND lower(u.email) = lower(l.email))
      WHERE COALESCE(u.email, l.email, '') <> ''
      GROUP BY l.ip, acct_key, u.id, u."userNo", u.email, l.email, u.nickname, u."bannedAt"
    )
    SELECT
      ip,
      count(DISTINCT acct_key)::int AS "accountCount",
      to_char(max(last_ts) AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'MM-DD HH24:MI') AS "lastSeen",
      json_agg(
        json_build_object(
          'userNo', "userNo",
          'email', email,
          'nickname', nickname,
          'bannedAt', "bannedAt",
          'jobs', jobs
        )
        ORDER BY "userNo" NULLS LAST
      ) AS accounts
    FROM per_acct
    GROUP BY ip
    HAVING count(DISTINCT acct_key) >= 2
    ORDER BY count(DISTINCT acct_key) DESC, max(last_ts) DESC
    LIMIT 30
  `;

  const ipStats = await db.$queryRaw<
    Array<{ totalLogs: number; uniqueIps: number; usersWithIp: number }>
  >`
    SELECT
      count(*)::int AS "totalLogs",
      count(DISTINCT ip)::int AS "uniqueIps",
      count(DISTINCT COALESCE("userId", lower(email)))::int AS "usersWithIp"
    FROM "UserIpLog"
  `;

  return NextResponse.json({
    ok: true,
    stats: {
      totalUsers: users.length,
      bannedUsers: users.filter((u) => Boolean(u.bannedAt)).length,
      totalLogs: ipStats[0]?.totalLogs ?? 0,
      uniqueIps: ipStats[0]?.uniqueIps ?? 0,
      usersWithIp: ipStats[0]?.usersWithIp ?? 0,
    },
    sharedIps,
    users,
  });
}
