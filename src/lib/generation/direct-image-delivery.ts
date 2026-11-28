import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { GenerationStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { getGenerationChannelById, getGenerationChannelForModel } from "@/lib/providers/built-in-provider";
import { supportsDirectImageDelivery } from "@/lib/generation/direct-image-options";
import { getEnv } from "@/lib/env";
import { imagePublicUrl } from "@/lib/storage/image-contract";
import { resolveManagedImageUrl } from "@/lib/storage/managed-image-storage";

const CLAIM_TTL_MS = 2 * 60 * 1000;
const RUN_TTL_MS = 12 * 60 * 1000;
const TIMED_OUT = "本地下载任务已超时";

export function getDirectImageRelay() {
  const configured = process.env.DIRECT_IMAGE_RELAY_URL;
  const secret = process.env.DIRECT_IMAGE_RELAY_SECRET;
  if (!configured || !secret || !/^[0-9a-f]{64}$/.test(secret)) return null;
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return { url: url.toString(), secret };
  } catch {
    return null;
  }
}

export function authenticatesRelay(request: Request) {
  const config = getDirectImageRelay();
  const auth = request.headers.get("Authorization") ?? "";
  if (!config || auth.length !== 71) return false;
  return timingSafeEqual(hash(auth), hash("Bearer " + config.secret));
}

function hash(value: string) {
  return createHash("sha256").update(value).digest();
}

export function newDirectImageTicket(now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hash(token).toString("hex"), expiresAt: new Date(now.getTime() + CLAIM_TTL_MS) };
}

export async function expireDirectImageJobs(userId: string, now = new Date()) {
  await db.generationJob.updateMany({
    where: {
      userId,
      localDeliveryExpiresAt: { lte: now },
      status: { in: [GenerationStatus.PENDING, GenerationStatus.PROCESSING] },
    },
    data: { status: GenerationStatus.FAILED, completedAt: now, errorMessage: TIMED_OUT, lockedAt: null },
  });
}

export async function claimDirectImageJob(id: string, token: string, now = new Date()) {
  const localDeliveryHash = hash(token).toString("hex");
  const updated = await db.generationJob.updateMany({
    where: { id, localDeliveryHash, localDeliveryExpiresAt: { gt: now }, status: GenerationStatus.PENDING },
    data: {
      status: GenerationStatus.PROCESSING,
      startedAt: now,
      lockedAt: now,
      localDeliveryExpiresAt: new Date(now.getTime() + RUN_TTL_MS),
    },
  });
  if (updated.count !== 1) return null;
  try {
    const job = await db.generationJob.findUniqueOrThrow({ where: { id } });
    if (!supportsDirectImageDelivery(job.model) || job.providerMode !== "BUILT_IN") {
      throw new Error("Unsupported direct delivery model");
    }
    const provider = job.providerChannelId
      ? await getGenerationChannelById(job.providerChannelId, job.model)
      : await getGenerationChannelForModel(job.model);
    const origin = getEnv().APP_URL;
    const references = await Promise.all(job.sourceImageUrls.map(async (url) => {
      const image = await resolveManagedImageUrl(url);
      if (!image || image.asset.state !== "AVAILABLE" || image.object?.state !== "READY") {
        throw new Error("Direct delivery reference unavailable");
      }
      return { url: imagePublicUrl(origin, image.asset.publicToken), mimeType: image.asset.mimeType };
    }));
    return {
      generationType: job.generationType,
      count: job.generationType === "IMAGE_TO_IMAGE" ? 1 : job.count,
      model: job.model,
      prompt: job.prompt,
      negativePrompt: job.negativePrompt,
      quality: job.quality,
      outputFormat: job.outputFormat,
      outputCompression: job.outputCompression,
      moderation: job.moderation,
      size: job.size,
      sourceImages: references,
      upstream: { baseUrl: provider.baseUrl, apiKey: provider.apiKey },
    };
  } catch {
    await finishDirectImageJob(id, token, 0);
    throw new Error("本地下载任务准备失败，请重试");
  }
}

export async function finishDirectImageJob(id: string, token: string, delivered: number, now = new Date()) {
  const localDeliveryHash = hash(token).toString("hex");
  const job = await db.generationJob.findFirst({
    where: { id, localDeliveryHash },
    select: { count: true, generationType: true, status: true, localOutputCount: true },
  });
  if (!job || !Number.isInteger(delivered) || delivered < 0 ||
      delivered > (job.generationType === "IMAGE_TO_IMAGE" ? 1 : job.count)) return false;
  const status = delivered > 0 ? GenerationStatus.SUCCEEDED : GenerationStatus.FAILED;
  if (job.status === status && job.localOutputCount === delivered) return true;
  if (job.status !== GenerationStatus.PROCESSING) return false;
  const result = await db.generationJob.updateMany({
    where: { id, localDeliveryHash, status: GenerationStatus.PROCESSING },
    data: {
      localOutputCount: delivered, status, completedAt: now, lockedAt: null,
      errorMessage: delivered > 0 ? null : "本地下载失败，请重试",
    },
  });
  return result.count === 1;
}
