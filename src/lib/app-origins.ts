export type AppOriginEnv = {
  APP_URL: string;
  APP_ALTERNATE_ORIGIN?: string | null;
};

const CANONICAL_IMAGE_TOKEN_PATH = /^\/media\/images\/([0-9a-f]{64})$/;

export function normalizeOrigin(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getPrimaryAppOrigin(env: AppOriginEnv): string {
  return normalizeOrigin(env.APP_URL) ?? env.APP_URL.replace(/\/+$/, "");
}

export function getAllowedAppOrigins(env: AppOriginEnv): string[] {
  const origins: string[] = [];
  const primary = normalizeOrigin(env.APP_URL);
  if (primary) origins.push(primary);
  const alternate = normalizeOrigin(env.APP_ALTERNATE_ORIGIN);
  if (alternate && !origins.includes(alternate)) origins.push(alternate);
  return origins.length > 0 ? origins : [env.APP_URL.replace(/\/+$/, "")];
}

function normalizeHostForOrigin(rawHost: string, protocol: string): string | null {
  const first = rawHost.split(",")[0]?.trim();
  if (!first || /[\s/@?#\\]/.test(first)) return null;
  try {
    return new URL(`${protocol}//${first}`).host.toLowerCase();
  } catch {
    return null;
  }
}

export function resolveAppOriginFromHeaders(
  headerSource: Pick<Headers, "get">,
  env: AppOriginEnv,
): string {
  const primary = getPrimaryAppOrigin(env);
  const allowed = getAllowedAppOrigins(env);
  if (allowed.length <= 1) return primary;

  // Trust only the Host header set by Cloudflare Tunnel / reverse proxy;
  // never trust client-supplied X-Forwarded-Host to avoid cache poisoning
  // and target-origin spoofing.
  const rawHost = headerSource.get("host")?.trim();
  if (!rawHost) return primary;

  for (const origin of allowed) {
    const parsed = new URL(origin);
    const normalized = normalizeHostForOrigin(rawHost, parsed.protocol);
    if (normalized && normalized === parsed.host.toLowerCase()) {
      return origin;
    }
  }
  return primary;
}

export function getOtherAppOrigin(
  currentOrigin: string,
  env: AppOriginEnv,
): string | null {
  const normalizedCurrent = normalizeOrigin(currentOrigin);
  const allowed = getAllowedAppOrigins(env);
  if (allowed.length < 2) return null;
  for (const origin of allowed) {
    if (origin !== normalizedCurrent) return origin;
  }
  return null;
}

export function extractManagedImageTokenFromAllowedOrigins(
  rawUrl: string,
  env: AppOriginEnv,
): string | null {
  if (!/^https?:\/\//.test(rawUrl)) return null;
  try {
    const source = new URL(rawUrl);
    if (source.search || source.hash || source.username || source.password) return null;
    const literalPath = rawUrl.match(/^https?:\/\/[^/@?#\\]+(\/[^?#]*)$/)?.[1];
    if (literalPath !== source.pathname) return null;
    const allowed = getAllowedAppOrigins(env);
    if (!allowed.includes(source.origin)) return null;
    const match = source.pathname.match(CANONICAL_IMAGE_TOKEN_PATH);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function canonicalizeManagedImageUrl(
  rawUrl: string,
  env: AppOriginEnv,
): string {
  const alternate = normalizeOrigin(env.APP_ALTERNATE_ORIGIN);
  const primary = getPrimaryAppOrigin(env);
  if (!alternate || alternate === primary) return rawUrl;
  const token = extractManagedImageTokenFromAllowedOrigins(rawUrl, env);
  if (!token) return rawUrl;
  try {
    const sourceOrigin = new URL(rawUrl).origin;
    if (sourceOrigin !== alternate) return rawUrl;
  } catch {
    return rawUrl;
  }
  return `${primary}/media/images/${token}`;
}

export function projectManagedImageUrl(
  rawUrl: string,
  targetOrigin: string,
  env: AppOriginEnv,
): string {
  if (!rawUrl) return rawUrl;
  const normalizedTarget = normalizeOrigin(targetOrigin);
  if (!normalizedTarget) return rawUrl;
  const token = extractManagedImageTokenFromAllowedOrigins(rawUrl, env);
  if (!token) return rawUrl;
  return `${normalizedTarget}/media/images/${token}`;
}

export function normalizeSafeReturnPath(raw?: string | null): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 512 ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return "/";
  }
  try {
    const parsed = new URL(trimmed, "https://narra.invalid");
    if (parsed.origin !== "https://narra.invalid") return "/";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}
