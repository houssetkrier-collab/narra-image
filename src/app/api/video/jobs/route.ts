import { z } from "zod";

import { ApiRateLimitError } from "@/lib/api-errors";
import { requireTurnstile } from "@/lib/auth/turnstile";
import { H3ApiError } from "@/lib/h3-video/client";
import { H3_MAX_PROMPT_CHARS } from "@/lib/h3-video/prompt-assist-shared";
import { listUserH3VideoJobs, submitH3VideoJob } from "@/lib/h3-video/service";
import { isRiskEnforcementError } from "@/lib/risk/contracts";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

const createH3JobSchema = z.object({
  modeName: z.string().trim().min(1, "请选择出片方式").max(64),
  prompt: z.string().max(H3_MAX_PROMPT_CHARS).optional(),
  width: z.number().int().min(256).max(1440).nullable().optional(),
  height: z.number().int().min(256).max(1440).nullable().optional(),
  seconds: z.number().int().min(1).max(60).nullable().optional(),
  samplerSteps: z.number().int().nullable().optional(),
  interpolate: z.boolean().nullable().optional(),
  images: z.array(z.string().trim().min(1)).max(9).optional(),
  refVideos: z.array(z.string().trim().min(1)).max(3).optional(),
  refAudios: z.array(z.string().trim().min(1)).max(3).optional(),
  video: z.string().trim().nullable().optional(),
  turnstileToken: z.string().trim().optional(),
});

export async function GET() {
  try {
    const user = await requireCurrentUserRecord();
    const data = await listUserH3VideoJobs(user.id);
    return jsonOk(data);
  } catch (error) {
    const message = getErrorMessage(error);
    return jsonError(message, message.includes("未登录") || message.includes("请先登录") ? 401 : 500);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireCurrentUserRecord();
    const body = createH3JobSchema.parse(await parseJsonBody(request));
    await requireTurnstile("generate", body.turnstileToken);

    const result = await submitH3VideoJob({
      userId: user.id,
      isAdmin: user.role === "ADMIN",
      body: {
        modeName: body.modeName,
        prompt: body.prompt,
        width: body.width,
        height: body.height,
        seconds: body.seconds,
        samplerSteps: body.samplerSteps,
        interpolate: body.interpolate,
        images: body.images,
        refVideos: body.refVideos,
        refAudios: body.refAudios,
        video: body.video,
      },
    });

    return jsonOk(result, { status: 201 });
  } catch (error) {
    if (isRiskEnforcementError(error)) {
      const response = jsonError(error.message, error.status, error.code);
      if (error.retryAfterSeconds !== null) {
        response.headers.set("Retry-After", String(error.retryAfterSeconds));
      }
      return response;
    }
    if (error instanceof ApiRateLimitError) {
      return jsonError(error.message, 429);
    }
    if (error instanceof H3ApiError) {
      const status =
        error.status === 429
          ? 429
          : error.status === 403
            ? 503
            : error.status >= 400 && error.status < 500
              ? 400
              : 502;
      const friendly =
        error.code === "too_many_jobs"
          ? "上游 H3 并发队列已满，请稍等片刻再提交（未扣次数）"
          : error.code === "card_exhausted"
            ? "站点 H3 卡密额度已用尽，请联系管理员续充（未扣次数）"
            : error.message;
      return jsonError(friendly, status);
    }
    const message = getErrorMessage(error);
    return jsonError(
      message,
      message.includes("未登录") || message.includes("请先登录") ? 401 : 400,
    );
  }
}
