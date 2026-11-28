import "server-only";

import { headers } from "next/headers";

import {
  type AppOriginEnv,
  getOtherAppOrigin,
  getPrimaryAppOrigin,
  projectManagedImageUrl,
  resolveAppOriginFromHeaders,
} from "@/lib/app-origins";
import { getEnv } from "@/lib/env";

export type DomainSwitchTarget = {
  currentOrigin: string;
  targetOrigin: string;
  targetHost: string;
};

function readOriginEnv(): AppOriginEnv {
  try {
    return getEnv();
  } catch {
    return {
      APP_URL: process.env.APP_URL || "http://localhost:3000",
      APP_ALTERNATE_ORIGIN: process.env.APP_ALTERNATE_ORIGIN,
    };
  }
}

export async function getRequestAppOrigin(request?: Request): Promise<string> {
  const env = readOriginEnv();
  if (request) {
    return resolveAppOriginFromHeaders(request.headers, env);
  }
  try {
    const headerStore = await headers();
    return resolveAppOriginFromHeaders(headerStore, env);
  } catch {
    return getPrimaryAppOrigin(env);
  }
}

export function projectManagedImageUrlForOrigin(
  rawUrl: string,
  targetOrigin: string,
): string {
  return projectManagedImageUrl(rawUrl, targetOrigin, readOriginEnv());
}

export async function getDomainSwitchTarget(
  request?: Request,
): Promise<DomainSwitchTarget | null> {
  const env = readOriginEnv();
  if (!env.APP_ALTERNATE_ORIGIN) return null;
  const currentOrigin = await getRequestAppOrigin(request);
  const targetOrigin = getOtherAppOrigin(currentOrigin, env);
  if (!targetOrigin) return null;
  return {
    currentOrigin,
    targetOrigin,
    targetHost: new URL(targetOrigin).host,
  };
}
