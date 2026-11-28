import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { normalizeOrigin, normalizeSafeReturnPath } from "@/lib/app-origins";

const HANDOFF_TTL_SECONDS = 30;
const MAX_CLOCK_SKEW_SECONDS = 5;
const MAX_TRACKED_JTIS = 5000;
const KEY_DOMAIN_CONTEXT = "narra:domain-handoff:v1";

type HandoffPayload = {
  typ: "domain_handoff";
  userId: string;
  targetOrigin: string;
  returnTo: string;
  jti: string;
  iat: number;
  exp: number;
};

export type VerifiedHandoff = {
  userId: string;
  returnTo: string;
};

const consumedJtis = new Map<string, number>();

function deriveHandoffKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(KEY_DOMAIN_CONTEXT).digest();
}

function signSegment(value: string, key: Buffer): string {
  return createHmac("sha256", key).update(value).digest("base64url");
}

function pruneConsumedJtis(nowSec: number): void {
  for (const [jti, exp] of consumedJtis.entries()) {
    if (exp <= nowSec) consumedJtis.delete(jti);
  }
  if (consumedJtis.size > MAX_TRACKED_JTIS) {
    const overflow = consumedJtis.size - MAX_TRACKED_JTIS;
    let removed = 0;
    for (const jti of consumedJtis.keys()) {
      consumedJtis.delete(jti);
      removed += 1;
      if (removed >= overflow) break;
    }
  }
}

export function createHandoffToken(
  input: {
    userId: string;
    targetOrigin: string;
    returnTo: string;
  },
  secret: string,
  nowMs = Date.now(),
): string {
  const normalizedTarget = normalizeOrigin(input.targetOrigin);
  if (!normalizedTarget || !input.userId) {
    throw new Error("无效的跨域切换参数");
  }
  const issuedAt = Math.floor(nowMs / 1000);
  const payload: HandoffPayload = {
    typ: "domain_handoff",
    userId: input.userId,
    targetOrigin: normalizedTarget,
    returnTo: normalizeSafeReturnPath(input.returnTo),
    jti: randomBytes(16).toString("base64url"),
    iat: issuedAt,
    exp: issuedAt + HANDOFF_TTL_SECONDS,
  };

  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = signSegment(encoded, deriveHandoffKey(secret));
  return `${encoded}.${signature}`;
}

export function verifyAndConsumeHandoffToken(
  token: string,
  expectedTargetOrigin: string,
  secret: string,
  nowMs = Date.now(),
): VerifiedHandoff | null {
  const normalizedExpected = normalizeOrigin(expectedTargetOrigin);
  if (!normalizedExpected || !token || token.length > 2048) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = signSegment(encoded, deriveHandoffKey(secret));
  const actualBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  let parsed: Partial<HandoffPayload>;
  try {
    parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as Partial<HandoffPayload>;
  } catch {
    return null;
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (
    parsed.typ !== "domain_handoff" ||
    typeof parsed.userId !== "string" ||
    !parsed.userId ||
    typeof parsed.targetOrigin !== "string" ||
    parsed.targetOrigin !== normalizedExpected ||
    typeof parsed.jti !== "string" ||
    parsed.jti.length < 16 ||
    typeof parsed.iat !== "number" ||
    typeof parsed.exp !== "number" ||
    parsed.exp <= nowSec ||
    parsed.iat > nowSec + MAX_CLOCK_SKEW_SECONDS ||
    parsed.exp - parsed.iat > HANDOFF_TTL_SECONDS + MAX_CLOCK_SKEW_SECONDS
  ) {
    return null;
  }

  pruneConsumedJtis(nowSec);
  if (consumedJtis.has(parsed.jti)) {
    return null;
  }
  consumedJtis.set(parsed.jti, parsed.exp);

  return {
    userId: parsed.userId,
    returnTo: normalizeSafeReturnPath(parsed.returnTo),
  };
}

export function clearConsumedHandoffTokensForTests(): void {
  consumedJtis.clear();
}
