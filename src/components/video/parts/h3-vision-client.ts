"use client";

import { formatPromptAssetTag, type H3PresetInfo } from "@/lib/h3-video/catalog";
import {
  getImageAssetRoleLabel,
  H3_MAX_VISION_DATA_URL_CHARS,
  H3_MAX_VISION_IMAGES,
  type H3VisionAttachment,
} from "@/lib/h3-video/prompt-assist-shared";

export type VisionCandidateImage = {
  name: string;
  role?: string;
  note?: string;
  file?: File;
  previewUrl?: string;
};

const MAX_EDGE_PX = 768;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("无法读取参考图用于视觉理解"));
    img.src = src;
  });
}

async function compressImageToDataUrl(candidate: VisionCandidateImage): Promise<string | null> {
  let objectUrlToRevoke: string | null = null;
  let sourceUrl = candidate.previewUrl;
  if (!sourceUrl && candidate.file) {
    objectUrlToRevoke = URL.createObjectURL(candidate.file);
    sourceUrl = objectUrlToRevoke;
  }
  if (!sourceUrl) return null;

  try {
    const img = await loadImageElement(sourceUrl);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) return null;

    const scale = Math.min(1, MAX_EDGE_PX / Math.max(naturalW, naturalH));
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);

    for (const quality of [0.78, 0.62, 0.48]) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= H3_MAX_VISION_DATA_URL_CHARS) {
        return dataUrl;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (objectUrlToRevoke) {
      URL.revokeObjectURL(objectUrlToRevoke);
    }
  }
}

export async function prepareVisionAttachments(
  images: VisionCandidateImage[],
  preset: Pick<H3PresetInfo, "family">,
): Promise<{ attachments: H3VisionAttachment[]; skippedOverflow: number }> {
  const capped = images.slice(0, H3_MAX_VISION_IMAGES);
  const skippedOverflow = Math.max(0, images.length - H3_MAX_VISION_IMAGES);
  const attachments: H3VisionAttachment[] = [];

  for (let i = 0; i < capped.length; i++) {
    const item = capped[i];
    const dataUrl = await compressImageToDataUrl(item);
    if (!dataUrl) continue;
    const tag = formatPromptAssetTag(preset, "image", i + 1);
    const roleLabel = getImageAssetRoleLabel(item.role ?? "character");
    const label = item.note?.trim() ? `${roleLabel} · ${item.note.trim()}` : roleLabel;
    attachments.push({ tag, label, dataUrl });
  }

  return { attachments, skippedOverflow };
}
