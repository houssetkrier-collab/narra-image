import { NextResponse } from "next/server";

import { getOtherAppOrigin, normalizeSafeReturnPath } from "@/lib/app-origins";
import { createHandoffToken } from "@/lib/auth/handoff-token";
import { getEnv } from "@/lib/env";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getRequestAppOrigin } from "@/lib/server/request-origin";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
};

export async function POST(request: Request) {
  const env = getEnv();
  const currentOrigin = await getRequestAppOrigin(request);
  const targetOrigin = getOtherAppOrigin(currentOrigin, env);
  if (!targetOrigin) {
    return NextResponse.json(
      { error: "未配置可切换的备用域名" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  let returnTo = "/";
  try {
    const body = (await request.json()) as { returnTo?: unknown };
    if (typeof body?.returnTo === "string") {
      returnTo = normalizeSafeReturnPath(body.returnTo);
    }
  } catch {
    returnTo = "/";
  }

  const targetHost = new URL(targetOrigin).host;
  const user = await getCurrentUserRecord();

  if (!user) {
    return NextResponse.json(
      {
        authenticated: false,
        targetHost,
        url: `${targetOrigin}${returnTo}`,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  const token = createHandoffToken(
    {
      userId: user.id,
      targetOrigin,
      returnTo,
    },
    env.AUTH_SECRET,
  );

  return NextResponse.json(
    {
      authenticated: true,
      targetHost,
      url: `${targetOrigin}/api/auth/handoff?token=${encodeURIComponent(token)}`,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
