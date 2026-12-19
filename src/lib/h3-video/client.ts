import "server-only";

import { createHash } from "node:crypto";
import { isIP } from "node:net";

import { isPrivateAddress } from "@/lib/server/safe-remote-url";
import {
  H3_DEFAULT_PRESETS,
  presetGroupFromFamily,
  type H3PresetFamily,
  type H3PresetInfo,
  type H3UpstreamCreatePayload,
} from "./catalog";

const PRESET_CACHE_TTL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 180_000;
export const H3_MEDIA_DOWNLOAD_TIMEOUT_MS = 300_000;
const MAX_MEDIA_REDIRECTS = 3;

export const H3_MAX_VIDEO_DOWNLOAD_BYTES = 256 * 1024 * 1024;
export const H3_MAX_POSTER_DOWNLOAD_BYTES = 16 * 1024 * 1024;
export const H3_JOB_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export const H3_UPSTREAM_JOB_STATUSES = new Set([
  "pending",
  "running",
  "done",
  "failed",
  "cancelled",
] as const);

export class H3ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "H3ApiError";
    this.status = status;
    this.code = code;
  }
}

export type H3UpstreamJob = {
  id: string;
  status: "pending" | "running" | "done" | "failed" | "cancelled";
  preset: string;
  workflow_id: string;
  prompt: string;
  width: number | null;
  height: number | null;
  seconds: number | null;
  sampler_steps: number | null;
  interpolate: boolean | null;
  progress: string;
  error: string;
  has_video: boolean;
  has_poster: boolean;
  created_at: string;
  started_at: string;
  finished_at: string;
  client_request_id: string;
};

type CachedPresets = {
  cacheKey: string;
  expiresAt: number;
  presets: H3PresetInfo[];
};

let presetCache: CachedPresets | null = null;

function apiUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/api/v1${path.startsWith("/") ? path : `/${path}`}`;
}

export function normalizeH3JobId(raw: unknown): string {
  const str =
    typeof raw === "string"
      ? raw.trim()
      : typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0
        ? String(raw)
        : "";
  if (!str || !H3_JOB_ID_PATTERN.test(str)) {
    throw new H3ApiError(502, "invalid_job_id", "H3 返回的任务标识格式无效");
  }
  return str;
}

function normalizeUpstreamJob(raw: unknown): H3UpstreamJob {
  if (!raw || typeof raw !== "object") {
    throw new H3ApiError(502, "invalid_job_payload", "H3 返回的任务数据格式异常");
  }
  const obj = raw as Record<string, unknown>;
  const id = normalizeH3JobId(obj.id);
  const rawStatus = typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
  if (!H3_UPSTREAM_JOB_STATUSES.has(rawStatus as H3UpstreamJob["status"])) {
    throw new H3ApiError(502, "invalid_job_status", `H3 返回了未知任务状态：${rawStatus || "empty"}`);
  }
  return {
    id,
    status: rawStatus as H3UpstreamJob["status"],
    preset: typeof obj.preset === "string" ? obj.preset : "",
    workflow_id: typeof obj.workflow_id === "string" ? obj.workflow_id : "",
    prompt: typeof obj.prompt === "string" ? obj.prompt : "",
    width: typeof obj.width === "number" && Number.isFinite(obj.width) ? obj.width : null,
    height: typeof obj.height === "number" && Number.isFinite(obj.height) ? obj.height : null,
    seconds: typeof obj.seconds === "number" && Number.isFinite(obj.seconds) ? obj.seconds : null,
    sampler_steps:
      typeof obj.sampler_steps === "number" && Number.isFinite(obj.sampler_steps)
        ? obj.sampler_steps
        : null,
    interpolate: typeof obj.interpolate === "boolean" ? obj.interpolate : null,
    progress: typeof obj.progress === "string" ? obj.progress : "",
    error: typeof obj.error === "string" ? obj.error : "",
    has_video: Boolean(obj.has_video),
    has_poster: Boolean(obj.has_poster),
    created_at: typeof obj.created_at === "string" ? obj.created_at : "",
    started_at: typeof obj.started_at === "string" ? obj.started_at : "",
    finished_at: typeof obj.finished_at === "string" ? obj.finished_at : "",
    client_request_id: typeof obj.client_request_id === "string" ? obj.client_request_id : "",
  };
}

export function assertSafeH3TransferUrl(rawUrl: string, trustedBaseUrl?: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, trustedBaseUrl);
  } catch {
    throw new H3ApiError(502, "invalid_transfer_url", "H3 返回的媒体传输地址无效");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new H3ApiError(502, "invalid_transfer_protocol", "H3 返回的媒体传输协议不受支持");
  }
  if (parsed.username || parsed.password) {
    throw new H3ApiError(502, "invalid_transfer_credentials", "H3 返回的媒体地址不允许携带凭据");
  }
  if (trustedBaseUrl) {
    try {
      const trustedOrigin = new URL(trustedBaseUrl).origin;
      if (parsed.origin === trustedOrigin) {
        return parsed.href;
      }
    } catch {
      // Ignore malformed trustedBaseUrl and apply strict public checks below
    }
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".home.arpa") ||
    (!hostname.includes(".") && isIP(hostname) === 0)
  ) {
    throw new H3ApiError(502, "unsafe_transfer_host", "已拦截指向本地或内网主机的媒体地址");
  }
  if (isIP(hostname) !== 0 && isPrivateAddress(hostname)) {
    throw new H3ApiError(502, "unsafe_transfer_ip", "已拦截指向内网或保留 IP 的媒体地址");
  }
  return parsed.href;
}

function hashCardKey(cardCode: string): string {
  return createHash("sha256").update(cardCode).digest("hex").slice(0, 16);
}

function authHeaders(cardCode: string, extra?: Record<string, string>): HeadersInit {
  return {
    Authorization: `Bearer ${cardCode}`,
    ...extra,
  };
}

async function parseErrorResponse(response: Response): Promise<H3ApiError> {
  const raw = await response.text().catch(() => "");
  let code = `http_${response.status}`;
  let message = `H3 接口返回 HTTP ${response.status}`;

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: string | { message?: string; code?: string };
        message?: string;
        detail?: unknown;
      };
      if (typeof parsed.error === "string") {
        code = parsed.error;
      } else if (parsed.error && typeof parsed.error === "object") {
        if (parsed.error.code) code = parsed.error.code;
        if (parsed.error.message) message = parsed.error.message;
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        message = parsed.message.trim();
      } else if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
        message = "请求参数格式校验未通过";
      }
    } catch {
      message = raw.slice(0, 200);
    }
  }

  return new H3ApiError(response.status, code, message);
}

async function readJsonOrThrow<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as T;
}

function normalizeFamily(value: unknown): H3PresetFamily | null {
  if (
    value === "direct" ||
    value === "recipe" ||
    value === "upscale" ||
    value === "motion" ||
    value === "template"
  ) {
    return value;
  }
  return null;
}

function normalizePresetRecord(raw: Record<string, unknown>): H3PresetInfo | null {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const family = normalizeFamily(raw.family);
  if (!name || !family) return null;

  const fallback = H3_DEFAULT_PRESETS.find((item) => item.name === name);
  const label =
    typeof raw.label === "string" && raw.label.trim()
      ? raw.label.trim()
      : fallback?.label ?? name;
  const inputKind = raw.input_kind === "video" ? "video" : "text";
  const durations = Array.isArray(raw.durations)
    ? raw.durations.filter((d): d is number => typeof d === "number" && Number.isFinite(d))
    : fallback?.durations ?? [];
  const heights = Array.isArray(raw.heights)
    ? raw.heights.filter((h): h is number => typeof h === "number" && Number.isFinite(h))
    : fallback?.heights;

  return {
    name,
    label,
    family,
    group: presetGroupFromFamily(family),
    inputKind,
    maxImages: typeof raw.max_images === "number" ? raw.max_images : fallback?.maxImages ?? 0,
    maxRefVideos:
      typeof raw.max_ref_videos === "number" ? raw.max_ref_videos : fallback?.maxRefVideos ?? 0,
    maxRefAudios:
      typeof raw.max_ref_audios === "number" ? raw.max_ref_audios : fallback?.maxRefAudios ?? 0,
    defaultSeconds:
      typeof raw.default_seconds === "number"
        ? raw.default_seconds
        : fallback?.defaultSeconds ?? durations[0] ?? 8,
    durations,
    width: typeof raw.width === "number" ? raw.width : fallback?.width,
    height: typeof raw.height === "number" ? raw.height : fallback?.height,
    canvasWidth:
      typeof raw.canvas_width === "number" ? raw.canvas_width : fallback?.canvasWidth,
    canvasHeight:
      typeof raw.canvas_height === "number" ? raw.canvas_height : fallback?.canvasHeight,
    heights,
    available: typeof raw.available === "boolean" ? raw.available : true,
    description: fallback?.description ?? `${label}（${family}）`,
  };
}

export async function fetchH3Presets(
  baseUrl: string,
  cardCode: string,
  options: { bypassCache?: boolean } = {},
): Promise<{ presets: H3PresetInfo[]; source: "live" | "fallback" }> {
  if (!cardCode.trim()) {
    return { presets: H3_DEFAULT_PRESETS, source: "fallback" };
  }

  const cacheKey = `${baseUrl}:${hashCardKey(cardCode)}`;
  if (!options.bypassCache && presetCache && presetCache.cacheKey === cacheKey && presetCache.expiresAt > Date.now()) {
    return { presets: presetCache.presets, source: "live" };
  }

  const response = await fetch(apiUrl(baseUrl, "/presets"), {
    headers: authHeaders(cardCode),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });
  const data = await readJsonOrThrow<{ presets?: Array<Record<string, unknown>> }>(response);
  const normalized = (data.presets ?? [])
    .map(normalizePresetRecord)
    .filter((item): item is H3PresetInfo => item !== null);

  if (normalized.length === 0) {
    return { presets: H3_DEFAULT_PRESETS, source: "fallback" };
  }

  presetCache = {
    cacheKey,
    expiresAt: Date.now() + PRESET_CACHE_TTL_MS,
    presets: normalized,
  };
  return { presets: normalized, source: "live" };
}

export function clearH3PresetCache() {
  presetCache = null;
}

export async function uploadH3Asset(
  baseUrl: string,
  cardCode: string,
  input: {
    buffer: Uint8Array;
    filename: string;
    mimeType: string;
    kind: "image" | "video" | "audio";
  },
): Promise<{ ref: string; name: string; size: number; seconds: number | null }> {
  // Zero-copy view for fetch/Blob so large video uploads do not duplicate memory
  const bodyBytes = new Uint8Array(
    input.buffer.buffer as ArrayBuffer,
    input.buffer.byteOffset,
    input.buffer.byteLength,
  );
  // 优先走 H3 推荐的三步直传（presign -> PUT -> commit），失败自动降级表单上传
  try {
    const presignRes = await fetch(apiUrl(baseUrl, "/uploads/presign"), {
      method: "POST",
      headers: authHeaders(cardCode, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        name: input.filename,
        size: input.buffer.byteLength,
        mime: input.mimeType || "application/octet-stream",
        kind: input.kind,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (presignRes.ok) {
      const presign = (await presignRes.json()) as {
        url?: string;
        urls?: string[];
        key?: string;
        contentType?: string;
      };
      const putUrls = (presign.urls && presign.urls.length > 0 ? presign.urls : [presign.url])
        .filter((u): u is string => typeof u === "string" && u.length > 0);
      if (presign.key && putUrls.length > 0) {
        let putOk = false;
        const putContentType = presign.contentType || input.mimeType || "application/octet-stream";
        for (const targetUrl of putUrls) {
          let safeTargetUrl: string;
          try {
            safeTargetUrl = assertSafeH3TransferUrl(targetUrl, baseUrl);
          } catch {
            continue;
          }
          try {
            const putRes = await fetch(safeTargetUrl, {
              method: "PUT",
              headers: { "Content-Type": putContentType },
              body: bodyBytes,
              redirect: "manual",
              signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
            });
            if (putRes.ok) {
              putOk = true;
              break;
            }
          } catch {
            // Try next mirror URL
          }
        }
        if (putOk) {
          const commitRes = await fetch(apiUrl(baseUrl, "/uploads/commit"), {
            method: "POST",
            headers: authHeaders(cardCode, { "Content-Type": "application/json" }),
            body: JSON.stringify({
              key: presign.key,
              name: input.filename,
              kind: input.kind,
            }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
          const committed = await readJsonOrThrow<{
            item: { ref: string; name?: string; size?: number; seconds?: number | null };
          }>(commitRes);
          return {
            ref: committed.item.ref,
            name: committed.item.name || input.filename,
            size: committed.item.size ?? input.buffer.byteLength,
            seconds: committed.item.seconds ?? null,
          };
        }
      }
    } else if (presignRes.status >= 400 && presignRes.status < 500 && presignRes.status !== 404) {
      throw await parseErrorResponse(presignRes);
    }
  } catch (error) {
    if (error instanceof H3ApiError && error.status >= 400 && error.status < 500) {
      throw error;
    }
    // Fall through to multipart upload
  }

  const formData = new FormData();
  const blob = new Blob([bodyBytes], {
    type: input.mimeType || "application/octet-stream",
  });
  let endpointPath = "/uploads";
  if (input.kind === "image") {
    formData.append("files", blob, input.filename);
  } else if (input.kind === "video") {
    endpointPath = "/uploads/video";
    formData.append("file", blob, input.filename);
  } else {
    endpointPath = "/uploads/audio";
    formData.append("file", blob, input.filename);
  }

  const response = await fetch(apiUrl(baseUrl, endpointPath), {
    method: "POST",
    headers: authHeaders(cardCode),
    body: formData,
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });

  if (input.kind === "image") {
    const data = await readJsonOrThrow<{
      items: Array<{ ref: string; name?: string; size?: number }>;
    }>(response);
    const first = data.items?.[0];
    if (!first?.ref) {
      throw new H3ApiError(502, "upload_invalid", "上传成功但未返回素材 ref");
    }
    return {
      ref: first.ref,
      name: first.name || input.filename,
      size: first.size ?? input.buffer.byteLength,
      seconds: null,
    };
  }

  const data = await readJsonOrThrow<{
    item: { ref: string; name?: string; size?: number; seconds?: number | null };
  }>(response);
  if (!data.item?.ref) {
    throw new H3ApiError(502, "upload_invalid", "上传成功但未返回素材 ref");
  }
  return {
    ref: data.item.ref,
    name: data.item.name || input.filename,
    size: data.item.size ?? input.buffer.byteLength,
    seconds: data.item.seconds ?? null,
  };
}

export async function createH3Job(
  baseUrl: string,
  cardCode: string,
  payload: H3UpstreamCreatePayload,
  idempotencyKey: string,
): Promise<{ job: H3UpstreamJob; replayed: boolean }> {
  const response = await fetch(apiUrl(baseUrl, "/jobs"), {
    method: "POST",
    headers: authHeaders(cardCode, {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    }),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = await readJsonOrThrow<{ job: unknown; replayed?: boolean }>(response);
  return { job: normalizeUpstreamJob(data.job), replayed: Boolean(data.replayed) };
}

export async function getH3Job(
  baseUrl: string,
  cardCode: string,
  h3JobId: string,
): Promise<H3UpstreamJob> {
  const safeId = encodeURIComponent(normalizeH3JobId(h3JobId));
  const response = await fetch(apiUrl(baseUrl, `/jobs/${safeId}`), {
    headers: authHeaders(cardCode),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });
  const data = await readJsonOrThrow<{ job: unknown }>(response);
  return normalizeUpstreamJob(data.job);
}

export async function getH3JobByRequestId(
  baseUrl: string,
  cardCode: string,
  clientRequestId: string,
): Promise<H3UpstreamJob | null> {
  const response = await fetch(
    apiUrl(baseUrl, `/jobs/by-request/${encodeURIComponent(clientRequestId)}`),
    {
      headers: authHeaders(cardCode),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    },
  );
  if (response.status === 404) return null;
  const data = await readJsonOrThrow<{ job: unknown }>(response);
  return normalizeUpstreamJob(data.job);
}

export async function cancelH3Job(
  baseUrl: string,
  cardCode: string,
  h3JobId: string,
): Promise<H3UpstreamJob> {
  const safeId = encodeURIComponent(normalizeH3JobId(h3JobId));
  const response = await fetch(apiUrl(baseUrl, `/jobs/${safeId}/cancel`), {
    method: "POST",
    headers: authHeaders(cardCode),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = await readJsonOrThrow<{ job: unknown }>(response);
  return normalizeUpstreamJob(data.job);
}

export async function deleteH3Job(
  baseUrl: string,
  cardCode: string,
  h3JobId: string,
): Promise<void> {
  const safeId = encodeURIComponent(normalizeH3JobId(h3JobId));
  const response = await fetch(apiUrl(baseUrl, `/jobs/${safeId}`), {
    method: "DELETE",
    headers: authHeaders(cardCode),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 404) return;
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
}

export async function resolveH3MediaLocation(
  baseUrl: string,
  cardCode: string,
  h3JobId: string,
  kind: "video" | "poster",
  download = false,
  options: { range?: string | null; timeoutMs?: number } = {},
): Promise<{ redirectUrl: string } | { response: Response }> {
  const safeId = encodeURIComponent(normalizeH3JobId(h3JobId));
  const suffix = kind === "video"
    ? `/jobs/${safeId}/video${download ? "?download=1" : ""}`
    : `/jobs/${safeId}/poster`;
  const extraHeaders = options.range ? { Range: options.range } : undefined;
  const response = await fetch(apiUrl(baseUrl, suffix), {
    headers: authHeaders(cardCode, extraHeaders),
    redirect: "manual",
    signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });

  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) {
      throw new H3ApiError(502, "missing_redirect", "H3 未返回成片下载地址");
    }
    const resolved = assertSafeH3TransferUrl(location, baseUrl);
    return { redirectUrl: resolved };
  }

  if (!response.ok && response.status !== 416) {
    throw await parseErrorResponse(response);
  }
  return { response };
}

async function fetchMediaFollowingSafeRedirects(
  initialUrl: string,
  trustedBaseUrl: string,
  kind: "video" | "poster",
): Promise<Response> {
  let currentUrl = assertSafeH3TransferUrl(initialUrl, trustedBaseUrl);
  const signal = AbortSignal.timeout(H3_MEDIA_DOWNLOAD_TIMEOUT_MS);

  for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop++) {
    // Follow 302 without forwarding the card code to third-party object storage
    const fileRes = await fetch(currentUrl, {
      redirect: "manual",
      signal,
      cache: "no-store",
    });
    if (fileRes.status >= 300 && fileRes.status < 400) {
      const nextLocation = fileRes.headers.get("location");
      await fileRes.body?.cancel().catch(() => undefined);
      if (!nextLocation || hop === MAX_MEDIA_REDIRECTS) {
        throw new H3ApiError(502, "media_redirect_failed", `下载 H3 ${kind} 重定向异常`);
      }
      currentUrl = assertSafeH3TransferUrl(nextLocation, currentUrl);
      continue;
    }
    if (!fileRes.ok) {
      throw new H3ApiError(
        fileRes.status,
        "media_download_failed",
        `下载 H3 ${kind} 失败：HTTP ${fileRes.status}`,
      );
    }
    return fileRes;
  }

  throw new H3ApiError(502, "media_redirect_failed", `下载 H3 ${kind} 重定向次数超限`);
}

export async function openH3MediaStream(
  baseUrl: string,
  cardCode: string,
  h3JobId: string,
  kind: "video" | "poster",
): Promise<{
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength: number | null;
}> {
  const maxBytes = kind === "video" ? H3_MAX_VIDEO_DOWNLOAD_BYTES : H3_MAX_POSTER_DOWNLOAD_BYTES;
  const firstStep = await resolveH3MediaLocation(baseUrl, cardCode, h3JobId, kind, kind === "video", {
    timeoutMs: H3_MEDIA_DOWNLOAD_TIMEOUT_MS,
  });

  let targetResponse: Response;
  if ("response" in firstStep) {
    targetResponse = firstStep.response;
    if (!targetResponse.ok) throw await parseErrorResponse(targetResponse);
  } else {
    targetResponse = await fetchMediaFollowingSafeRedirects(firstStep.redirectUrl, baseUrl, kind);
  }

  const declaredRaw = targetResponse.headers.get("content-length");
  const declared = declaredRaw ? Number(declaredRaw) : NaN;
  if (Number.isFinite(declared) && declared > maxBytes) {
    await targetResponse.body?.cancel().catch(() => undefined);
    throw new Error("成片文件体积超出上限");
  }
  if (!targetResponse.body) {
    throw new Error("成片响应体为空");
  }

  return {
    stream: targetResponse.body,
    contentType: targetResponse.headers.get("content-type") || "application/octet-stream",
    contentLength: Number.isFinite(declared) && declared > 0 ? declared : null,
  };
}

async function readResponseBytesWithLimit(
  response: Response,
  maxBytes: number,
): Promise<{ buffer: Buffer; contentType: string }> {
  const declared = Number(response.headers.get("content-length") || "0");
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("成片文件体积超出上限");
  }
  if (!response.body) {
    throw new Error("成片响应体为空");
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error("成片文件体积超出上限");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  return {
    buffer: Buffer.concat(chunks, total),
    contentType: response.headers.get("content-type") || "application/octet-stream",
  };
}

export async function downloadH3MediaBuffer(
  baseUrl: string,
  cardCode: string,
  h3JobId: string,
  kind: "video" | "poster",
): Promise<{ buffer: Buffer; contentType: string }> {
  const maxBytes = kind === "video" ? H3_MAX_VIDEO_DOWNLOAD_BYTES : H3_MAX_POSTER_DOWNLOAD_BYTES;
  const firstStep = await resolveH3MediaLocation(baseUrl, cardCode, h3JobId, kind, kind === "video", {
    timeoutMs: H3_MEDIA_DOWNLOAD_TIMEOUT_MS,
  });
  if ("response" in firstStep) {
    if (!firstStep.response.ok) throw await parseErrorResponse(firstStep.response);
    return readResponseBytesWithLimit(firstStep.response, maxBytes);
  }

  const fileRes = await fetchMediaFollowingSafeRedirects(firstStep.redirectUrl, baseUrl, kind);
  return readResponseBytesWithLimit(fileRes, maxBytes);
}
