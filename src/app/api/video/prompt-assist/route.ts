import { z } from "zod";

import { filterAllowedH3Presets, getPresetByName, H3_DEFAULT_PRESETS } from "@/lib/h3-video/catalog";
import { fetchH3Presets } from "@/lib/h3-video/client";
import { getH3VideoConfig, type ResolvedPromptAssistConfig } from "@/lib/h3-video/config";
import {
  consumeH3PromptAssistQuota,
  generateH3VideoPrompt,
  PromptAssistRefusalError,
  testPromptAssistConnection,
} from "@/lib/h3-video/prompt-assist";
import { H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS } from "@/lib/h3-video/prompt-assist-shared";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 用户自带 API（BYOK）：仅当次请求内存透传，绝不写入数据库、不缓存、不打印日志。
const userApiSchema = z
  .object({
    baseUrl: z.string().trim().url("请输入合法的 API Base URL").max(512),
    apiKey: z.string().trim().min(1, "请填写 API Key").max(512),
    model: z.string().trim().min(1, "请填写模型名称").max(128),
    systemPrompt: z.string().max(H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS).optional(),
  })
  .optional();

const promptAssistSchema = z.object({
  action: z.enum(["generate", "test"]).default("generate"),
  userApi: userApiSchema,
  idea: z.string().trim().max(2000).default(""),
  stage: z.enum(["direct", "script", "compile"]).default("direct"),
  format: z.enum(["h3_official", "cn_storyboard"]).default("h3_official"),
  style: z
    .enum(["cinematic", "short_drama", "anime", "action", "commercial", "documentary", "sensual"])
    .default("cinematic"),
  nsfw: z.boolean().default(false),
  adultMode: z.enum(["off", "artistic", "explicit"]).optional(),
  skipBuiltInAdultInstructions: z.boolean().default(false),
  modeName: z.string().trim().min(1).max(64).default("standard"),
  currentPrompt: z.string().max(4000).optional(),
  draftScript: z.string().max(4000).optional(),
  assetCounts: z
    .object({
      images: z.number().int().min(0).max(9).default(0),
      refVideos: z.number().int().min(0).max(3).default(0),
      refAudios: z.number().int().min(0).max(3).default(0),
    })
    .default({ images: 0, refVideos: 0, refAudios: 0 }),
});

export async function POST(request: Request) {
  let user: Awaited<ReturnType<typeof requireCurrentUserRecord>>;
  try {
    user = await requireCurrentUserRecord();
  } catch (error) {
    const message = getErrorMessage(error);
    return jsonError(
      message,
      message.includes("未登录") || message.includes("请先登录") ? 401 : 500,
    );
  }

  try {
    const isAdmin = user.role === "ADMIN";
    const config = await getH3VideoConfig();
    if (!config.enabled && !isAdmin) {
      return jsonError("视频生成功能暂未开放", 403);
    }

    const body = promptAssistSchema.parse(await parseJsonBody(request));

    if (!consumeH3PromptAssistQuota(user.id)) {
      return jsonError("AI 写词请求过于频繁（每分钟最多 12 次），请稍候再试", 429);
    }

    const usingUserApi = Boolean(body.userApi);
    let activeConfig: ResolvedPromptAssistConfig | null = null;
    if (body.userApi) {
      activeConfig = {
        baseUrl: body.userApi.baseUrl,
        apiKey: body.userApi.apiKey,
        model: body.userApi.model,
        systemPrompt: body.userApi.systemPrompt?.trim() || config.promptAssist?.systemPrompt || "",
      };
    } else if (config.promptAssist && (config.promptAssistEnabled || isAdmin)) {
      activeConfig = config.promptAssist;
    }

    if (!activeConfig) {
      return jsonError("请先在「导演设置」中填入你自己的 OpenAI 兼容 API（仅保存在本地浏览器，后台不收录）", 400);
    }

    if (body.action === "test") {
      const tested = await testPromptAssistConnection(activeConfig, {
        enforcePublicHttps: usingUserApi,
      });
      return jsonOk(tested);
    }

    if (body.stage === "compile") {
      if (!body.draftScript?.trim()) {
        return jsonError("请先生成或填写中文分镜剧本再编译", 400);
      }
    } else if (!body.idea.trim() && !body.currentPrompt?.trim()) {
      return jsonError("请输入画面想法或先填写一段提示词草稿", 400);
    }

    const { presets: rawPresets } = await fetchH3Presets(config.baseUrl, config.cardCode).catch(() => ({
      presets: H3_DEFAULT_PRESETS,
      source: "fallback" as const,
    }));
    const allowed = filterAllowedH3Presets(rawPresets);
    const preset = getPresetByName(allowed, body.modeName) ?? allowed[0] ?? H3_DEFAULT_PRESETS[0];

    const result = await generateH3VideoPrompt(
      activeConfig,
      {
        idea: body.idea,
        stage: body.stage,
        format: body.format,
        style: body.style,
        nsfw: body.nsfw,
        adultMode: body.adultMode,
        skipBuiltInAdultInstructions:
          usingUserApi && Boolean(body.userApi?.systemPrompt?.trim()) && body.skipBuiltInAdultInstructions,
        modeName: preset.name,
        modeLabel: preset.label,
        presetFamily: preset.family,
        seconds: preset.defaultSeconds || 15,
        width: preset.width ?? preset.canvasWidth ?? null,
        height: preset.height ?? preset.canvasHeight ?? null,
        assetCounts: body.assetCounts,
        currentPrompt: body.currentPrompt,
        draftScript: body.draftScript,
      },
      { enforcePublicHttps: usingUserApi },
    );

    return jsonOk({
      prompt: result.prompt,
      model: result.model,
      stage: body.stage,
      format: body.format,
    });
  } catch (error) {
    if (error instanceof PromptAssistRefusalError) {
      return jsonError(error.message, 422);
    }
    const message = getErrorMessage(error);
    const status = message.includes("调用失败") || message.includes("AI 接口") ? 502 : 400;
    return jsonError(message, status);
  }
}
