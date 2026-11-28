import { NextResponse, type NextRequest } from "next/server";

import { getAllowedAppOrigins, normalizeOrigin, resolveAppOriginFromHeaders } from "@/lib/app-origins";
import { getEnv } from "@/lib/env";
import { externalApiCorsHeaders, isExternalApiPath } from "@/lib/external-api/cors";
import { managedImageOptimizerRewrite } from "@/lib/storage/image-optimizer";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function proxy(request: NextRequest) {
  if (isExternalApiPath(request.nextUrl.pathname)) {
    const response = request.method === "OPTIONS"
      ? new NextResponse(null, { status: 204 })
      : NextResponse.next();
    externalApiCorsHeaders(request).forEach((value, name) => {
      response.headers.set(name, value);
    });
    return response;
  }

  const environment = getEnv();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    const origin = request.headers.get("origin");
    const normalizedOrigin = normalizeOrigin(origin);
    const alternateOrigin = normalizeOrigin(environment.APP_ALTERNATE_ORIGIN);
    const requestOrigin = resolveAppOriginFromHeaders(request.headers, environment);
    const alternateSameOrigin = Boolean(
      normalizedOrigin
      && alternateOrigin
      && normalizedOrigin === alternateOrigin
      && normalizedOrigin === requestOrigin,
    );
    if (!SAFE_METHODS.has(request.method) && origin !== null
      && normalizedOrigin !== new URL(environment.APP_URL).origin && !alternateSameOrigin) {
      return NextResponse.json({ error: "跨站请求已拒绝" }, { status: 403 });
    }
    return NextResponse.next();
  }

  const rewritten = environment.IMAGE_STORAGE_MANAGED_ENABLED
    ? managedImageOptimizerRewrite(request.url, getAllowedAppOrigins(environment)) : null;
  return rewritten ? NextResponse.rewrite(rewritten) : NextResponse.next();
}

export const config = {
  matcher: [
    "/api/:path*",
    "/_next/image",
    "/v1/:path*",
    "/models",
    "/images/generations",
    "/images/edits",
    "/chat/completions",
    "/chat/completion",
    "/responses",
  ],
};
