import "server-only";

import { db } from "@/lib/db";
import { recordModerationRiskEvent } from "@/lib/risk/engine";
import { resolveModerationConfig } from "@/lib/moderation/config";
import { detectManagedImageMime } from "@/lib/storage/managed-image-storage";
import { matchSensitiveWords } from "@/lib/moderation/sensitive-words";

const MODERATION_TIMEOUT_MS = 8_000;
const MAX_REFERENCE_BYTES = 24 * 1024 * 1024;
const SUPPORTED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export class ModerationReferenceError extends Error {}

export const MODERATION_BLOCK_MESSAGE = "提交内容包含违规描述，已拒绝生成";

type ModerationCheckInput = {
  required?: boolean;
  references?: () => Promise<readonly Buffer[]>;
  userId: string;
  prompt?: string | null;
  negativePrompt?: string | null;
};

export type ModerationCheckResult =
  | { allowed: true }
  | { allowed: false; message: string; status?: number };

type AiModerationOutcome =
  | { blocked: false }
  | { blocked: true; score: number; category: string | null };

/** 站内图片渠道在 AI 审核启用后须通过审核，其他渠道保留原行为。 */
export async function checkGenerationInput(
  input: ModerationCheckInput,
): Promise<ModerationCheckResult> {
  const cfg = await resolveModerationConfig();
  if (!cfg.isEnabled) {
    return { allowed: true };
  }

  // 1. 敏感词
  if (cfg.sensitiveWordsEnabled) {
    const hits = matchSensitiveWords(input.prompt, input.negativePrompt);
    if (hits.length > 0) {
      const review = await db.contentReview.create({
        data: {
          category: hits[0]?.category ?? null,
          hitWords: Array.from(new Set(hits.map((hit) => hit.word))),
          kind: "sensitive_word",
          negativePrompt: input.negativePrompt || null,
          prompt: input.prompt ?? "",
          userId: input.userId,
        },
      });
      await recordModerationRiskEvent({
        userId: input.userId, sourceJobId: review?.id, reason: MODERATION_BLOCK_MESSAGE,
        metadata: { kind: "sensitive_word", hitWords: hits.map((hit) => hit.word) },
      }).catch(() => undefined);
      return { allowed: false, message: MODERATION_BLOCK_MESSAGE };
    }
  }

  if (cfg.aiEnabled && input.required && (!cfg.aiBaseUrl || !cfg.aiApiKey)) {
    return { allowed: false, message: "内容审核暂不可用，请稍后重试", status: 503 };
  }
  if (cfg.aiEnabled && cfg.aiBaseUrl && cfg.aiApiKey && (input.prompt || input.references)) {
    try {
      const references = (await input.references?.()) ?? [];
      const outcome = await callModerationAi(cfg, input.prompt ?? "", references);
      if (outcome.blocked) {
        const review = await db.contentReview.create({
          data: {
            aiModel: cfg.aiModel,
            aiScore: outcome.score,
            category: outcome.category,
            kind: "ai_moderation",
            negativePrompt: input.negativePrompt || null,
            prompt: input.prompt ?? "",
            userId: input.userId,
          },
        });
        await recordModerationRiskEvent({
          userId: input.userId, sourceJobId: review?.id, reason: MODERATION_BLOCK_MESSAGE,
          metadata: { kind: "ai_moderation", score: outcome.score, category: outcome.category },
        }).catch(() => undefined);
        return { allowed: false, message: MODERATION_BLOCK_MESSAGE };
      }
    } catch (error) {
      if (error instanceof ModerationReferenceError) {
        return { allowed: false, message: error.message, status: 400 };
      }
      console.warn("[moderation] AI 审核异常");
      if (input.required) return { allowed: false, message: "内容审核暂不可用，请稍后重试", status: 503 };
    }
  }

  return { allowed: true };
}

async function callModerationAi(
  cfg: Awaited<ReturnType<typeof resolveModerationConfig>>,
  text: string,
  references: readonly Buffer[],
): Promise<AiModerationOutcome> {
  if (references.reduce((total, data) => total + data.length, 0) > MAX_REFERENCE_BYTES) {
    throw new ModerationReferenceError("参考图总大小不能超过 24 MB");
  }
  const images = references.map((data) => {
    let mimeType: string;
    try {
      mimeType = detectManagedImageMime(data);
    } catch {
      throw new ModerationReferenceError("无法读取参考图片，请上传有效的图片文件");
    }
    if (!SUPPORTED_MIME_TYPES.has(mimeType)) {
      throw new ModerationReferenceError("审核支持 PNG、JPEG、WebP 和 GIF 参考图");
    }
    return { type: "image_url", image_url: { url: "data:" + mimeType + ";base64," + data.toString("base64") } };
  });
  if (!text && images.length === 0) return { blocked: false };
  const input = images.length > 0
    ? [...(text ? [{ type: "text", text }] : []), ...images]
    : text;
  const baseUrl = (cfg.aiBaseUrl ?? "").replace(/\/+$/, "");
  const response = await fetch(`${baseUrl}/moderations`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cfg.aiApiKey ? { Authorization: `Bearer ${cfg.aiApiKey}` } : {}),
    },
    body: JSON.stringify({
      input,
      ...(cfg.aiModel ? { model: cfg.aiModel } : {}),
    }),
    signal: AbortSignal.timeout(MODERATION_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `moderation request failed: ${response.status} ${await response.text().catch(() => "")}`,
    );
  }

  const data = (await response.json()) as {
    results?: Array<{ flagged?: boolean; category_scores?: Record<string, number> }>;
  };
  const result = data.results?.[0];
  if (typeof result?.flagged !== "boolean" || !result.category_scores
    || !Object.values(result.category_scores).some((score) => typeof score === "number" && Number.isFinite(score))) {
    throw new Error("AI 审核结果无效");
  }
  const flagged = result.flagged;
  const categoryScores = result.category_scores;
  const maxScore = Object.values(categoryScores).reduce(
    (max, score) => Math.max(max, Number(score) || 0),
    0,
  );

  if (flagged || maxScore >= cfg.aiThreshold) {
    const topCategory = Object.entries(categoryScores).sort(
      (left, right) => (right[1] ?? 0) - (left[1] ?? 0),
    )[0]?.[0] ?? null;
    return { blocked: true, score: maxScore, category: topCategory };
  }

  return { blocked: false };
}
