import { H3_UPLOAD_MAX_BYTES, type H3UploadKind } from "@/lib/h3-video/catalog";
import { H3ApiError, uploadH3Asset } from "@/lib/h3-video/client";
import { getH3VideoConfig } from "@/lib/h3-video/config";
import { tryAcquireH3UploadSlot } from "@/lib/h3-video/upload-rate-limit";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseKind(raw: FormDataEntryValue | null, mimeType: string): H3UploadKind {
  if (raw === "image" || raw === "video" || raw === "audio") {
    return raw;
  }
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return "image";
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
    const isAdmin = user.role === "ADMIN";
    const config = await getH3VideoConfig();
    if (!config.enabled && !isAdmin) {
      return jsonError("视频生成功能暂未开放", 403);
    }
    if (!config.cardCode) {
      return jsonError("管理员尚未配置 H3 视频卡密", 503);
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

    const uploaded = await uploadH3Asset(config.baseUrl, config.cardCode, {
      buffer: new Uint8Array(await entry.arrayBuffer()),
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
