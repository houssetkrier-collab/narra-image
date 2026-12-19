import { H3_UPLOAD_MAX_BYTES, type H3UploadKind } from "@/lib/h3-video/catalog";
import { H3ApiError, uploadH3Asset } from "@/lib/h3-video/client";
import { getH3VideoConfig } from "@/lib/h3-video/config";
import { tryAcquireH3UploadSlot } from "@/lib/h3-video/upload-rate-limit";
import { isRiskEnforcementError } from "@/lib/risk/contracts";
import { assertUserGenerationAllowed } from "@/lib/risk/engine";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_MULTIPART_CONTENT_LENGTH = H3_UPLOAD_MAX_BYTES.video + 2 * 1024 * 1024;
const ALLOWED_VIDEO_EXTS = new Set(["mp4", "mov", "webm", "m4v", "mkv", "avi"]);
const ALLOWED_AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "ogg", "flac", "aac", "opus", "webm"]);

function parseKind(raw: FormDataEntryValue | null, mimeType: string): H3UploadKind {
  if (raw === "image" || raw === "video" || raw === "audio") {
    return raw;
  }
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return "image";
}

function hasValidImageMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // GIF
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return true;
  // WebP (RIFF....WEBP)
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return true;
  }
  // BMP
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return true;
  // ISO BMFF (AVIF / HEIC / HEIF): ....ftyp
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return true;
  return false;
}

function validateUploadContent(kind: H3UploadKind, bytes: Uint8Array, filename: string, mimeType: string): string | null {
  const normalizedMime = mimeType.toLowerCase();
  const ext = filename.includes(".") ? filename.split(".").pop()?.toLowerCase() ?? "" : "";

  if (kind === "image") {
    if (!hasValidImageMagic(bytes)) {
      return "请上传有效的图片文件（支持 PNG / JPEG / WebP / GIF / AVIF）";
    }
    return null;
  }

  if (kind === "video") {
    const okMime = normalizedMime.startsWith("video/") || normalizedMime === "" || normalizedMime === "application/octet-stream";
    const okExt = !ext || ALLOWED_VIDEO_EXTS.has(ext);
    const hasContainerMagic =
      bytes.byteLength >= 12 &&
      ((bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) || // MP4/MOV ftyp
        (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) || // WebM/MKV EBML
        (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)); // AVI RIFF
    if (!okMime || (!okExt && !hasContainerMagic)) {
      return "请上传有效的视频文件（支持 MP4 / MOV / WebM）";
    }
    return null;
  }

  const okMime =
    normalizedMime.startsWith("audio/") ||
    normalizedMime === "video/webm" ||
    normalizedMime === "" ||
    normalizedMime === "application/octet-stream";
  const okExt = !ext || ALLOWED_AUDIO_EXTS.has(ext);
  if (!okMime || !okExt) {
    return "请上传有效的音频文件（支持 MP3 / WAV / M4A / OGG / FLAC）";
  }
  return null;
}

export async function POST(request: Request) {
  let user: Awaited<ReturnType<typeof requireCurrentUserRecord>>;
  try {
    user = await requireCurrentUserRecord();
  } catch (error) {
    const message = getErrorMessage(error);
    return jsonError(message, message.includes("未登录") || message.includes("请先登录") ? 401 : 500);
  }

  let releaseUploadSlot: (() => void) | undefined;
  try {
    await assertUserGenerationAllowed(user.id);

    const isAdmin = user.role === "ADMIN";
    const config = await getH3VideoConfig();
    if (!config.enabled && !isAdmin) {
      return jsonError("视频生成功能暂未开放", 403);
    }
    if (!config.cardCode) {
      return jsonError("管理员尚未配置 H3 视频卡密", 503);
    }

    const declaredLength = Number(request.headers.get("content-length") || "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_MULTIPART_CONTENT_LENGTH) {
      return jsonError("上传文件体积超过服务端允许上限（最大 64 MB）", 413);
    }

    const slot = tryAcquireH3UploadSlot(user.id);
    if (!slot.ok) {
      return jsonError(
        slot.reason === "concurrency" ? "同时最多上传 2 个素材，请等待当前上传完成" : "每分钟最多上传 20 个素材，请稍后再试",
        429,
      );
    }
    releaseUploadSlot = slot.release;

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch (error) {
      if (error instanceof TypeError) return jsonError("上传请求不是有效的表单数据", 400);
      throw error;
    }
    const entry = formData.get("file");
    if (!(entry instanceof File) || entry.size <= 0) {
      return jsonError("请选择要上传的素材文件", 400);
    }

    const kind = parseKind(formData.get("kind"), entry.type || "");
    const maxBytes = H3_UPLOAD_MAX_BYTES[kind];
    if (entry.size > maxBytes) {
      const limitMB = Math.round(maxBytes / (1024 * 1024));
      return jsonError(`单个${kind === "image" ? "图片" : kind === "video" ? "视频" : "音频"}不能超过 ${limitMB} MB`, 400);
    }

    const buffer = new Uint8Array(await entry.arrayBuffer());
    const contentError = validateUploadContent(kind, buffer, entry.name || "", entry.type || "");
    if (contentError) {
      return jsonError(contentError, 400);
    }

    const uploaded = await uploadH3Asset(config.baseUrl, config.cardCode, {
      buffer,
      filename: entry.name || `${kind}.bin`,
      mimeType: entry.type || "application/octet-stream",
      kind,
    });

    return jsonOk({
      kind,
      name: uploaded.name,
      ref: uploaded.ref,
      seconds: uploaded.seconds,
      size: uploaded.size,
    });
  } catch (error) {
    if (isRiskEnforcementError(error)) {
      const response = jsonError(error.message, error.status, error.code);
      if (error.retryAfterSeconds !== null) {
        response.headers.set("Retry-After", String(error.retryAfterSeconds));
      }
      return response;
    }
    if (error instanceof H3ApiError) {
      const status =
        error.status === 429
          ? 429
          : [400, 413, 415, 422].includes(error.status)
            ? 400
            : 502;
      return jsonError(error.message, status);
    }
    return jsonError(getErrorMessage(error), 500);
  } finally {
    releaseUploadSlot?.();
  }
}
