import { z } from "zod";

import { db } from "@/lib/db";
import { beijingDayStart } from "@/lib/generation/daily-image-quota";
import { filterAllowedH3Presets } from "@/lib/h3-video/catalog";
import { clearH3PresetCache, fetchH3Presets, H3ApiError } from "@/lib/h3-video/client";
import {
  DEFAULT_H3_BASE_URL,
  getH3VideoAdminConfigDTO,
  getH3VideoConfig,
  saveH3VideoConfig,
} from "@/lib/h3-video/config";
import { testPromptAssistConnection } from "@/lib/h3-video/prompt-assist";
import { H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS } from "@/lib/h3-video/prompt-assist-shared";
import { getTodaySiteDailyVideoUsed } from "@/lib/h3-video/quota";
import { testR2Connection } from "@/lib/h3-video/r2-storage";
import { requireAdminRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

function resolveAdminAuthStatus(error: unknown): 401 | 403 | null {
  const message = getErrorMessage(error);
  if (message.includes("请先登录") || message.includes("未登录")) return 401;
  if (message.includes("没有管理员权限")) return 403;
  return null;
}

const httpUrlSchema = z
  .string()
  .trim()
  .url("请输入合法的 HTTP/HTTPS 地址")
  .refine((val) => /^https?:\/\//i.test(val), "仅支持 http:// 或 https:// 协议");

const updateSchema = z.object({
  enabled: z.boolean(),
  baseUrl: httpUrlSchema.default(DEFAULT_H3_BASE_URL),
  cardCode: z.string().trim().max(256).nullable().optional(),
  clearCardCode: z.boolean().optional(),
  siteDailyLimit: z.number().int().min(0).max(100_000).optional(),
  dailyLimitPerUser: z.number().int().min(0).max(1000),
  maxActivePerUser: z.number().int().min(1).max(10),
  r2Endpoint: z.union([z.literal(""), httpUrlSchema]).default(""),
  r2Bucket: z.string().trim().max(128).default(""),
  r2PublicBaseUrl: z.union([z.literal(""), httpUrlSchema]).default(""),
  r2AccessKeyId: z.string().trim().max(256).default(""),
  r2SecretAccessKey: z.string().trim().max(512).nullable().optional(),
  clearR2Secret: z.boolean().optional(),
  promptAssistEnabled: z.boolean().optional(),
  promptAssistBaseUrl: z.union([z.literal(""), httpUrlSchema]).optional(),
  promptAssistModel: z.string().trim().max(128).optional(),
  promptAssistApiKey: z.string().trim().max(512).nullable().optional(),
  clearPromptAssistApiKey: z.boolean().optional(),
  promptAssistSystemPrompt: z.string().max(H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS).optional(),
});

const testSchema = z.object({
  action: z.enum(["test_h3", "test_r2", "test_prompt_assist"]),
  baseUrl: z.string().trim().optional(),
  cardCode: z.string().trim().optional(),
  r2Endpoint: z.string().trim().optional(),
  r2Bucket: z.string().trim().optional(),
  r2PublicBaseUrl: z.string().trim().optional(),
  r2AccessKeyId: z.string().trim().optional(),
  r2SecretAccessKey: z.string().trim().optional(),
  promptAssistBaseUrl: z.string().trim().optional(),
  promptAssistModel: z.string().trim().optional(),
  promptAssistApiKey: z.string().trim().optional(),
});

async function getVideoStats() {
  const dayStart = beijingDayStart();
  const [totalJobs, todayJobs, todaySiteDailyUsed, activeJobs, r2PersistedJobs, failedJobs] =
    await Promise.all([
      db.h3VideoJob.count(),
      db.h3VideoJob.count({ where: { createdAt: { gte: dayStart } } }),
      getTodaySiteDailyVideoUsed(),
      db.h3VideoJob.count({
        where: { status: { in: ["submitting", "pending", "running", "persisting"] } },
      }),
      db.h3VideoJob.count({ where: { storageBackend: "r2" } }),
      db.h3VideoJob.count({ where: { status: "failed" } }),
    ]);
  return { totalJobs, todayJobs, todaySiteDailyUsed, activeJobs, r2PersistedJobs, failedJobs };
}

export async function GET() {
  try {
    await requireAdminRecord();
  } catch (error) {
    return jsonError(getErrorMessage(error), resolveAdminAuthStatus(error) ?? 403);
  }

  try {
    const [config, stats] = await Promise.all([
      getH3VideoAdminConfigDTO(),
      getVideoStats(),
    ]);
    return jsonOk({ config, stats });
  } catch (error) {
    return jsonError(getErrorMessage(error), 500);
  }
}

export async function PATCH(request: Request) {
  let admin: Awaited<ReturnType<typeof requireAdminRecord>>;
  try {
    admin = await requireAdminRecord();
  } catch (error) {
    return jsonError(getErrorMessage(error), resolveAdminAuthStatus(error) ?? 403);
  }

  try {
    const body = updateSchema.parse(await parseJsonBody(request));
    const config = await saveH3VideoConfig({
      enabled: body.enabled,
      baseUrl: body.baseUrl,
      cardCode: body.cardCode,
      clearCardCode: body.clearCardCode,
      siteDailyLimit: body.siteDailyLimit,
      dailyLimitPerUser: body.dailyLimitPerUser,
      maxActivePerUser: body.maxActivePerUser,
      r2Endpoint: body.r2Endpoint,
      r2Bucket: body.r2Bucket,
      r2PublicBaseUrl: body.r2PublicBaseUrl,
      r2AccessKeyId: body.r2AccessKeyId,
      r2SecretAccessKey: body.r2SecretAccessKey,
      clearR2Secret: body.clearR2Secret,
      promptAssistEnabled: body.promptAssistEnabled,
      promptAssistBaseUrl: body.promptAssistBaseUrl,
      promptAssistModel: body.promptAssistModel,
      promptAssistApiKey: body.promptAssistApiKey,
      clearPromptAssistApiKey: body.clearPromptAssistApiKey,
      promptAssistSystemPrompt: body.promptAssistSystemPrompt,
      updatedById: admin.id,
    });
    clearH3PresetCache();
    return jsonOk({ config });
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}

export async function POST(request: Request) {
  try {
    await requireAdminRecord();
  } catch (error) {
    return jsonError(getErrorMessage(error), resolveAdminAuthStatus(error) ?? 403);
  }

  try {
    const body = testSchema.parse(await parseJsonBody(request));
    const current = await getH3VideoConfig({ bypassCache: true });

    if (body.action === "test_h3") {
      const baseUrl = (body.baseUrl?.trim() || current.baseUrl).replace(/\/+$/, "").replace(/\/(?:api\/v1|v1)$/i, "");
      if (!/^https?:\/\//i.test(baseUrl)) {
        return jsonError("请输入合法的 HTTP/HTTPS H3 服务地址", 400);
      }
      const cardCode = body.cardCode?.trim() || current.cardCode;
      if (!cardCode) {
        return jsonError("请先填写 H3 卡密再测试连通性", 400);
      }
      const { presets } = await fetchH3Presets(baseUrl, cardCode, { bypassCache: true });
      const availableCount = presets.filter((item) => item.available).length;
      const allowedPresets = filterAllowedH3Presets(presets);
      const allowedAvailableCount = allowedPresets.filter((item) => item.available).length;
      return jsonOk({
        availableCount,
        presetCount: presets.length,
        allowedAvailableCount,
        allowedPresetCount: allowedPresets.length,
        presets: presets.map((p) => ({
          available: p.available,
          family: p.family,
          label: p.label,
          name: p.name,
        })),
      });
    }

    if (body.action === "test_prompt_assist") {
      const apiBaseUrl = (body.promptAssistBaseUrl?.trim() || current.promptAssist?.baseUrl || "").replace(/\/+$/, "");
      const model = body.promptAssistModel?.trim() || current.promptAssist?.model || "";
      const apiKey =
        body.promptAssistApiKey?.trim() ||
        current.promptAssist?.apiKey ||
        current.dbPromptAssistApiKey ||
        "";
      if (!apiBaseUrl || !model || !apiKey) {
        return jsonError("请完整填写 AI 提示词 API Base URL、Model 与 API Key", 400);
      }
      if (!/^https?:\/\//i.test(apiBaseUrl)) {
        return jsonError("请输入合法的 HTTP/HTTPS AI 提示词 API 地址", 400);
      }
      const tested = await testPromptAssistConnection({
        baseUrl: apiBaseUrl,
        apiKey,
        model,
      });
      return jsonOk(tested);
    }

    const overrideEndpoint = body.r2Endpoint?.trim().replace(/\/+$/, "") || "";
    const overrideBucket = body.r2Bucket?.trim() || "";
    const overrideAccessKeyId = body.r2AccessKeyId?.trim() || "";
    const overrideSecret = body.r2SecretAccessKey?.trim() || "";
    const overridePublicBaseUrl = body.r2PublicBaseUrl?.trim().replace(/\/+$/, "") || "";

    // Never reuse global env S3 credentials when admin is testing a custom DB R2 endpoint/key.
    const canFallbackToEnv =
      current.r2?.source === "env" && !overrideEndpoint && !overrideBucket && !overrideAccessKeyId;
    const savedR2 = current.r2?.source === "db" || canFallbackToEnv ? current.r2 : null;
    const endpoint = overrideEndpoint || savedR2?.endpoint || "";
    const bucket = overrideBucket || savedR2?.bucket || "";
    const accessKeyId = overrideAccessKeyId || savedR2?.accessKeyId || "";
    const secretAccessKey =
      overrideSecret ||
      current.dbR2SecretAccessKey ||
      (canFallbackToEnv ? savedR2?.secretAccessKey : "") ||
      "";
    const publicBaseUrl = overridePublicBaseUrl || savedR2?.publicBaseUrl || "";

    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      return jsonError("请完整填写 R2 Endpoint、Bucket、Access Key ID 与 Secret Access Key", 400);
    }
    if (!/^https?:\/\//i.test(endpoint)) {
      return jsonError("请输入合法的 HTTP/HTTPS R2 Endpoint", 400);
    }

    await testR2Connection({
      endpoint,
      bucket,
      accessKeyId,
      secretAccessKey,
      publicBaseUrl,
      source: "db",
    });

    return jsonOk({ bucket, ok: true });
  } catch (error) {
    if (error instanceof H3ApiError) {
      return jsonError(`H3 测试失败（HTTP ${error.status}）：${error.message}`, 400);
    }
    return jsonError(getErrorMessage(error), 400);
  }
}
