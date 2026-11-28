import { NextResponse } from "next/server";

import { verifyAndConsumeHandoffToken } from "@/lib/auth/handoff-token";
import { attachSessionCookie } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { fromPrismaRole } from "@/lib/prisma-mappers";
import { getRequestAppOrigin } from "@/lib/server/request-origin";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

function noStoreRedirect(url: string) {
  const response = NextResponse.redirect(url, 302);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function isPrefetchRequest(headers: Headers): boolean {
  if (headers.has("next-router-prefetch")) return true;
  const purposeValues = [
    headers.get("sec-purpose"),
    headers.get("purpose"),
    headers.get("x-purpose"),
    headers.get("x-moz"),
  ];
  return purposeValues.some(
    (value) =>
      typeof value === "string" &&
      /(prefetch|preview|prerender)/i.test(value),
  );
}

function isDisallowedNonNavigation(headers: Headers): boolean {
  const mode = headers.get("sec-fetch-mode")?.trim().toLowerCase();
  if (mode && mode !== "navigate") return true;
  const dest = headers.get("sec-fetch-dest")?.trim().toLowerCase();
  if (dest && dest !== "document") return true;
  return false;
}

export async function HEAD() {
  return new Response(null, {
    status: 405,
    headers: {
      ...NO_STORE_HEADERS,
      Allow: "GET",
    },
  });
}

export async function GET(request: Request) {
  // Reject prefetch / non-navigation subresource requests (e.g. <img> Login CSRF)
  // BEFORE consuming the single-use handoff token.
  if (isPrefetchRequest(request.headers)) {
    return new Response(null, { status: 400, headers: NO_STORE_HEADERS });
  }
  if (isDisallowedNonNavigation(request.headers)) {
    return new Response(null, { status: 403, headers: NO_STORE_HEADERS });
  }

  const env = getEnv();
  const currentOrigin = await getRequestAppOrigin(request);
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token") ?? "";

  const verified = verifyAndConsumeHandoffToken(
    token,
    currentOrigin,
    env.AUTH_SECRET,
  );
  if (!verified) {
    return noStoreRedirect(`${currentOrigin}/`);
  }

  const user = await db.user.findUnique({
    where: { id: verified.userId },
    select: {
      bannedAt: true,
      id: true,
      role: true,
    },
  });

  if (!user || user.bannedAt) {
    return noStoreRedirect(`${currentOrigin}/login`);
  }

  const response = noStoreRedirect(`${currentOrigin}${verified.returnTo}`);
  await attachSessionCookie(response, {
    role: fromPrismaRole(user.role),
    userId: user.id,
  });
  return response;
}
