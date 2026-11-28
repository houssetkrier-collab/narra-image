import "server-only";

import { headers } from "next/headers";

import { db } from "@/lib/db";

const DEFAULT_ACTIVE_THROTTLE_MS = 10 * 60 * 1000;
const recentIpCache = new Map<string, number>();
let ensureTablePromise: Promise<void> | null = null;

export function extractClientIp(h: Headers): string {
  const cf = h.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  const xri = h.get("x-real-ip")?.trim();
  if (xri) return xri;
  return "unknown";
}

export function extractUserAgent(h: Headers): string | null {
  const ua = h.get("user-agent")?.trim();
  if (!ua) return null;
  return ua.slice(0, 256);
}

export async function ensureIpLogTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      await db.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "UserIpLog" (
          id BIGSERIAL PRIMARY KEY,
          "userId" TEXT,
          email TEXT,
          ip TEXT NOT NULL,
          action TEXT NOT NULL,
          "userAgent" TEXT,
          "createdAt" TIMESTAMP NOT NULL DEFAULT now()
        )
      `);
      await db.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "UserIpLog_ip_idx" ON "UserIpLog" (ip)`,
      );
      await db.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "UserIpLog_userId_idx" ON "UserIpLog" ("userId")`,
      );
      await db.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "UserIpLog_createdAt_idx" ON "UserIpLog" ("createdAt" DESC)`,
      );
    })().catch(() => {
      ensureTablePromise = null;
    });
  }
  await ensureTablePromise;
}

export async function recordUserIp(params: {
  userId?: string | null;
  email?: string | null;
  ip: string;
  action: string;
  userAgent?: string | null;
  throttleMs?: number;
}): Promise<void> {
  const ip = params.ip?.trim();
  if (!ip || ip === "unknown") return;

  const userId = params.userId ?? null;
  const email = params.email ? params.email.trim().toLowerCase() : null;
  const throttleMs = params.throttleMs ?? 0;

  if (throttleMs > 0) {
    const cacheKey = `${params.action}:${userId ?? email ?? ""}:${ip}`;
    const now = Date.now();
    const prev = recentIpCache.get(cacheKey);
    if (prev && now - prev < throttleMs) {
      return;
    }
    if (recentIpCache.size > 5000) {
      recentIpCache.clear();
    }
    recentIpCache.set(cacheKey, now);
  }

  try {
    await ensureIpLogTable();
    await db.$executeRaw`
      INSERT INTO "UserIpLog" ("userId", email, ip, action, "userAgent")
      VALUES (${userId}, ${email}, ${ip}, ${params.action}, ${params.userAgent ?? null})
    `;
  } catch {
    // Non-fatal: never block auth or page loads
  }
}

export async function recordUserIpFromRequest(
  request: Request,
  params: {
    userId?: string | null;
    email?: string | null;
    action: string;
    throttleMs?: number;
  },
): Promise<void> {
  const ip = extractClientIp(request.headers);
  const userAgent = extractUserAgent(request.headers);
  await recordUserIp({
    ...params,
    ip,
    userAgent,
  });
}

export async function recordActiveSessionIp(
  userId: string,
  email: string,
): Promise<void> {
  try {
    const h = await headers();
    const ip = extractClientIp(h);
    const userAgent = extractUserAgent(h);
    await recordUserIp({
      userId,
      email,
      ip,
      action: "active",
      userAgent,
      throttleMs: DEFAULT_ACTIVE_THROTTLE_MS,
    });
  } catch {
    // Ignore outside request context
  }
}
