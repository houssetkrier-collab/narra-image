import { db } from "@/lib/db";
import { H3_MEDIA_DOWNLOAD_TIMEOUT_MS, H3ApiError, resolveH3MediaLocation } from "@/lib/h3-video/client";
import { buildR2PublicUrl, getH3VideoConfig } from "@/lib/h3-video/config";
import { getR2SignedMediaUrl } from "@/lib/h3-video/r2-storage";
import { getCurrentUserRecord } from "@/lib/server/current-user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function safeFilenameToken(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, "_") || "video";
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUserRecord();
  if (!user) {
    return new Response("请先登录", { status: 401 });
  }

  const { id } = await context.params;
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") === "poster" ? "poster" : "video";
  const download = url.searchParams.get("download") === "1";

  const job = await db.h3VideoJob.findUnique({ where: { id } });
  if (!job || (job.userId !== user.id && user.role !== "ADMIN")) {
    return new Response("Not Found", { status: 404 });
  }

  const config = await getH3VideoConfig();

  // 1. 优先从 Cloudflare R2 提供长期成片 / 封面（302 跳转签名或公开直链，不占服务器带宽，原生支持 Range 拖动）
  const r2Key = kind === "poster" ? job.r2PosterKey : job.r2VideoKey;
  const r2PublicUrl = buildR2PublicUrl(config.r2, r2Key);
  if (r2Key && config.r2) {
    if (r2PublicUrl && !download) {
      return new Response(null, {
        status: 302,
        headers: { Location: r2PublicUrl, "Cache-Control": "private, no-store" },
      });
    }
    try {
      const signed = await getR2SignedMediaUrl(config.r2, r2Key, {
        downloadFilename: download
          ? `narra-h3-${safeFilenameToken(job.h3JobId ?? job.id)}.${kind === "poster" ? "webp" : "mp4"}`
          : undefined,
        expiresInSeconds: 3600,
      });
      return new Response(null, {
        status: 302,
        headers: {
          Location: signed,
          "Cache-Control": "private, no-store",
        },
      });
    } catch {
      // Fall through to upstream if still available
    }
  }

  // 2. 回退到 H3 上游 302 跳转（服务端附带卡密拿到对象存储直链后再 302 给浏览器，不暴露卡密）
  if (!job.h3JobId || !config.cardCode) {
    return new Response("成片暂不可用", { status: 404 });
  }

  try {
    const resolved = await resolveH3MediaLocation(
      config.baseUrl,
      config.cardCode,
      job.h3JobId,
      kind,
      download,
      {
        range: request.headers.get("range"),
        timeoutMs: H3_MEDIA_DOWNLOAD_TIMEOUT_MS,
      },
    );
    if ("redirectUrl" in resolved) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: resolved.redirectUrl,
          "Cache-Control": "private, no-store",
        },
      });
    }

    const headers = new Headers();
    for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"]) {
      const value = resolved.response.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    if (download && resolved.response.status !== 416) {
      headers.set(
        "Content-Disposition",
        `attachment; filename="narra-h3-${safeFilenameToken(job.h3JobId)}.${kind === "poster" ? "webp" : "mp4"}"`,
      );
    }
    headers.set("Cache-Control", "private, no-store");
    return new Response(resolved.response.body, { status: resolved.response.status, headers });
  } catch (error) {
    if (error instanceof H3ApiError && error.status === 404) {
      return new Response("成片尚未生成或已超过 3 天保留期", { status: 404 });
    }
    return new Response("读取成片失败", { status: 502 });
  }
}
