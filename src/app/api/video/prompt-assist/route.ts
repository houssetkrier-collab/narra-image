import { z } from "zod";

import {
  filterAllowedH3Presets,
  getPresetByName,
  H3_DEFAULT_PRESETS,
  resolveEquivalentPreset,
} from "@/lib/h3-video/catalog";
import { fetchH3Presets } from "@/lib/h3-video/client";
import { getH3VideoConfig, type ResolvedPromptAssistConfig } from "@/lib/h3-video/config";
import {
  consumeH3PromptAssistQuota,
  generateH3VideoPrompt,
  PromptAssistRefusalError,
  testPromptAssistConnection,
} from "@/lib/h3-video/prompt-assist";
import {
  H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS,
  H3_MAX_EXTRA_DIRECTOR_NOTE_CHARS,
  H3_MAX_PROMPT_CHARS,
  H3_MAX_SUBJECT_BIBLE_CHARS,
  H3_MAX_VISION_DATA_URL_CHARS,
  H3_MAX_VISION_IMAGES,
} from "@/lib/h3-video/prompt-assist-shared";
import { isRiskEnforcementError } from "@/lib/risk/contracts";
import { assertUserGenerationAllowed } from "@/lib/risk/engine";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VISION_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

// 用户自带 API（BYOK）：仅当次请求内存透传，绝不写入数据库、不缓存、不打印日志。
const userApiSchema = z
  .object({
    baseUrl: z.string().trim().url("请输入合法的 API Base URL").max(512),
    apiKey: z.string().trim().min(1, "请填写 API Key").max(512),
    model: z.string().trim().min(1, "请填写模型名称").max(128),
    systemPrompt: z.string().max(H3_MAX_CUSTOM_SYSTEM_PROMPT_CHARS).optional(),
    omitTemperature: z.boolean().optional(),
    maxTokens: z.number().int().min(512).max(32_768).nullable().optional(),
  })
  .optional();

const assetMetaSchema = z.object({
  kind: z.enum(["image", "video", "audio"]),
  index: z.number().int().min(1).max(9),
  role: z.string().trim().max(40).default("character"),
  note: z.string().trim().max(120).optional(),
  name: z.string().trim().max(120).optional(),
});

const visionImageSchema = z.object({
  tag: z.string().trim().min(1).max(32),
  label: z.string().trim().min(1).max(80),
  dataUrl: z
    .string()
    .max(H3_MAX_VISION_DATA_URL_CHARS, "单张视觉参考图过大")
    .regex(VISION_DATA_URL_RE, "仅支持压缩后的 JPEG/PNG/WebP Base64 图像"),
});

const promptAssistSchema = z.object({
  action: z.enum(["generate", "test"]).default("generate"),
  stream: z.boolean().default(false),
  userApi: userApiSchema,
  idea: z.string().trim().max(4000).default(""),
  stage: z
    .enum(["direct", "script", "compile", "refine", "continue", "analyze_vision"])
    .default("direct"),
  format: z.enum(["h3_official", "h3_base", "cn_storyboard"]).default("h3_official"),
  style: z
    .enum([
      "cinematic",
      "short_drama",
      "anime",
      "3d_stylized",
      "action",
      "vfx_surreal",
      "commercial",
      "documentary",
      "sensual",
    ])
    .default("cinematic"),
  fidelity: z.enum(["strict", "expand", "improvise"]).default("expand"),
  pov: z.enum(["auto", "pov", "third"]).default("auto"),
  dialogueMode: z.enum(["keep", "auto", "silent"]).default("keep"),
  nsfw: z.boolean().default(false),
  adultMode: z.enum(["off", "artistic", "explicit"]).optional(),
  skipBuiltInAdultInstructions: z.boolean().default(false),
  modeName: z.string().trim().min(1).max(64).default("standard"),
  currentPrompt: z.string().max(H3_MAX_PROMPT_CHARS).optional(),
  draftScript: z.string().max(8000).optional(),
  subjectBible: z.string().max(H3_MAX_SUBJECT_BIBLE_CHARS).optional(),
  extraDirectorNote: z.string().max(H3_MAX_EXTRA_DIRECTOR_NOTE_CHARS).optional(),
  refineInstruction: z.string().trim().max(2000).optional(),
  assetCounts: z
    .object({
      images: z.number().int().min(0).max(9).default(0),
      refVideos: z.number().int().min(0).max(3).default(0),
      refAudios: z.number().int().min(0).max(3).default(0),
    })
    .default({ images: 0, refVideos: 0, refAudios: 0 }),
  assets: z.array(assetMetaSchema).max(15).optional(),
  visionImages: z.array(visionImageSchema).max(H3_MAX_VISION_IMAGES).optional(),
});

function formatSseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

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
    await assertUserGenerationAllowed(user.id);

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
        systemPrompt: body.userApi.systemPrompt?.trim() || "",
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
        omitTemperature: body.userApi?.omitTemperature === true,
      });
      return jsonOk(tested);
    }

    if (body.stage === "analyze_vision") {
      if (!body.visionImages || body.visionImages.length === 0) {
        return jsonError("请先上传参考图再提取视觉档案", 400);
      }
    } else if (body.stage === "compile") {
      if (!body.draftScript?.trim()) {
        return jsonError("请先生成或填写中文分镜剧本再编译", 400);
      }
    } else if (body.stage === "continue" || body.stage === "refine") {
      if (!body.currentPrompt?.trim()) {
        return jsonError("当前没有可微调或补全的提示词草稿", 400);
      }
    } else if (!body.idea.trim() && !body.currentPrompt?.trim()) {
      return jsonError("请输入画面想法或先填写一段提示词草稿", 400);
    }

    let preset = resolveEquivalentPreset(H3_DEFAULT_PRESETS, body.modeName);
    if (!preset) {
      const { presets: rawPresets } = await fetchH3Presets(config.baseUrl, config.cardCode).catch(() => ({
        presets: H3_DEFAULT_PRESETS,
        source: "fallback" as const,
      }));
      const allowed = filterAllowedH3Presets(rawPresets);
      preset = getPresetByName(allowed, body.modeName) ?? allowed[0] ?? H3_DEFAULT_PRESETS[0];
    }

    const redactSiteDebug = !usingUserApi && !isAdmin;

    const assistInput = {
      idea: body.idea,
      stage: body.stage,
      format: body.format,
      style: body.style,
      fidelity: body.fidelity,
      pov: body.pov,
      dialogueMode: body.dialogueMode,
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
      assets: body.assets,
      visionImages: body.visionImages,
      currentPrompt: body.currentPrompt,
      draftScript: body.draftScript,
      subjectBible: body.subjectBible,
      extraDirectorNote: body.extraDirectorNote,
      refineInstruction: body.refineInstruction,
      omitTemperature: body.userApi?.omitTemperature === true,
      maxTokens: body.userApi?.maxTokens ?? undefined,
    };

    if (body.stream) {
      const streamAbort = new AbortController();
      const onRequestAbort = () => streamAbort.abort(request.signal.reason ?? new Error("已停止生成"));
      if (request.signal.aborted) {
        streamAbort.abort(request.signal.reason ?? new Error("已停止生成"));
      } else {
        request.signal.addEventListener("abort", onRequestAbort, { once: true });
      }

      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          let closed = false;
          const send = (event: string, data: unknown) => {
            if (closed) return;
            try {
              controller.enqueue(formatSseEvent(event, data));
            } catch {
              closed = true;
            }
          };
          const close = () => {
            if (closed) return;
            closed = true;
            request.signal.removeEventListener("abort", onRequestAbort);
            try {
              controller.close();
            } catch {
              // Stream already closed by client abort
            }
          };

          try {
            const result = await generateH3VideoPrompt(activeConfig, assistInput, {
              enforcePublicHttps: usingUserApi,
              redactSiteDebug,
              stream: true,
              signal: streamAbort.signal,
              onDelta: (text) => send("delta", { text }),
              onProgress: (progress) => send("progress", progress),
            });
            send("done", {
              prompt: result.prompt,
              model: result.model,
              stage: body.stage,
              format: body.format,
              finishReason: result.finishReason,
              truncated: result.truncated,
              strippedTags: result.strippedTags,
              lint: result.lint,
              latencyMs: result.latencyMs,
              debug: result.debug,
            });
          } catch (error) {
            if (!streamAbort.signal.aborted) {
              const code =
                error instanceof PromptAssistRefusalError ? "refusal" : "upstream_error";
              send("error", { error: getErrorMessage(error), code });
            }
          } finally {
            close();
          }
        },
        cancel() {
          streamAbort.abort(new Error("客户端已取消连接"));
          request.signal.removeEventListener("abort", onRequestAbort);
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
    }

    const result = await generateH3VideoPrompt(activeConfig, assistInput, {
      enforcePublicHttps: usingUserApi,
      redactSiteDebug,
      stream: false,
      signal: request.signal,
    });

    return jsonOk({
      prompt: result.prompt,
      model: result.model,
      stage: body.stage,
      format: body.format,
      finishReason: result.finishReason,
      truncated: result.truncated,
      strippedTags: result.strippedTags,
      lint: result.lint,
      latencyMs: result.latencyMs,
      debug: result.debug,
    });
  } catch (error) {
    if (isRiskEnforcementError(error)) {
      const response = jsonError(error.message, error.status, error.code);
      if (error.retryAfterSeconds !== null) {
        response.headers.set("Retry-After", String(error.retryAfterSeconds));
      }
      return response;
    }
    if (error instanceof PromptAssistRefusalError) {
      return jsonError(error.message, 422);
    }
    const message = getErrorMessage(error);
    const status = message.includes("调用失败") || message.includes("AI 接口") ? 502 : 400;
    return jsonError(message, status);
  }
}
