import { z } from "zod";

import { db } from "@/lib/db";
import { beijingDayStart } from "@/lib/generation/daily-image-quota";
import { clearH3PresetCache, fetchH3Presets, H3ApiError } from "@/lib/h3-video/client";
import {
  DEFAULT_H3_BASE_URL,
  getH3VideoAdminConfigDTO,
  getH3VideoConfig,
  saveH3VideoConfig,
} from "@/lib/h3-video/config";
import { testPromptAssistConnection } from "@/lib/h3-video/prompt-assist";
import { H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS } from "@/lib/h3-video/prompt-assist-shared";
import { testR2Connection } from "@/lib/h3-video/r2-storage";
import { requireAdminRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

const updateSchema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string().trim().url("请输入合法的 H3 服务地址").default(DEFAULT_H3_BASE_URL),
  cardCode: z.string().trim().max(256).nullable().optional(),
  clearCardCode: z.boolean().optional(),
  dailyLimitPerUser: z.number().int().min(0).max(1000),
  maxActivePerUser: z.number().int().min(1).max(10),
  r2Endpoint: z.union([z.literal(""), z.string().trim().url("请输入合法的 R2 Endpoint")]).default(""),
  r2Bucket: z.string().trim().max(128).default(""),
  r2PublicBaseUrl: z.union([z.literal(""), z.string().trim().url("请输入合法的 R2 公开域名")]).default(""),
  r2AccessKeyId: z.string().trim().max(256).default(""),
  r2SecretAccessKey: z.string().trim().max(512).nullable().optional(),
  clearR2Secret: z.boolean().optional(),
  promptAssistEnabled: z.boolean().optional(),
  promptAssistBaseUrl: z
    .union([z.literal(""), z.string().trim().url("请输入合法的 AI 提示词 API 地址")])
    .optional(),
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
  const [totalJobs, todayJobs, activeJobs, r2PersistedJobs, failedJobs] = await Promise.all([
    db.h3VideoJob.count(),
    db.h3VideoJob.count({ where: { createdAt: { gte: dayStart } } }),
    db.h3VideoJob.count({
      where: { status: { in: ["submitting", "pending", "running", "persisting"] } },
    }),
    db.h3VideoJob.count({ where: { storageBackend: "r2" } }),
    db.h3VideoJob.count({ where: { status: "failed" } }),
  ]);
  return { totalJobs, todayJobs, activeJobs, r2PersistedJobs, failedJobs };
}

export async function GET() {
  try {
    await requireAdminRecord();
    const [config, stats] = await Promise.all([
      getH3VideoAdminConfigDTO(),
      getVideoStats(),
    ]);
    return jsonOk({ config, stats });
  } catch (error) {
    return jsonError(getErrorMessage(error), 403);
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await requireAdminRecord();
    const body = updateSchema.parse(await parseJsonBody(request));
    const config = await saveH3VideoConfig({
      enabled: body.enabled,
      baseUrl: body.baseUrl,
      cardCode: body.cardCode,
      clearCardCode: body.clearCardCode,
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
    const body = testSchema.parse(await parseJsonBody(request));
    const current = await getH3VideoConfig();

    if (body.action === "test_h3") {
      const baseUrl = (body.baseUrl?.trim() || current.baseUrl).replace(/\/+$/, "").replace(/\/(?:api\/v1|v1)$/i, "");
      const cardCode = body.cardCode?.trim() || current.cardCode;
      if (!cardCode) {
        return jsonError("请先填写 H3 卡密再测试连通性", 400);
      }
      const { presets } = await fetchH3Presets(baseUrl, cardCode, { bypassCache: true });
      const availableCount = presets.filter((item) => item.available).length;
      return jsonOk({
        availableCount,
        presetCount: presets.length,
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
      const apiKey = body.promptAssistApiKey?.trim() || current.promptAssist?.apiKey || "";
      if (!apiBaseUrl || !model || !apiKey) {
        return jsonError("请完整填写 AI 提示词 API Base URL、Model 与 API Key", 400);
      }
      const tested = await testPromptAssistConnection({
        baseUrl: apiBaseUrl,
        apiKey,
        model,
      });
      return jsonOk(tested);
    }

    const endpoint = (body.r2Endpoint?.trim() || current.r2?.endpoint || "").replace(/\/+$/, "");
    const bucket = body.r2Bucket?.trim() || current.r2?.bucket || "";
    const accessKeyId = body.r2AccessKeyId?.trim() || current.r2?.accessKeyId || "";
    const secretAccessKey = body.r2SecretAccessKey?.trim() || current.r2?.secretAccessKey || "";
    const publicBaseUrl = (body.r2PublicBaseUrl?.trim() || current.r2?.publicBaseUrl || "").replace(/\/+$/, "");

    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      return jsonError("请完整填写 R2 Endpoint、Bucket、Access Key ID 与 Secret Access Key", 400);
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
