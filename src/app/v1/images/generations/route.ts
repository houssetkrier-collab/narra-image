import { assertUserGenerationAllowed } from "@/lib/risk/engine";
import { isRiskEnforcementError } from "@/lib/risk/contracts";
import { formatImageGenerationData } from "@/lib/external-api/images";
import {
  isImageJsonKeepAliveRequest,
  openAiError,
  openAiImageJsonResponse,
  unixSeconds,
} from "@/lib/external-api/http";
import {
  isGatewayEnabled,
  runExternalGenerationViaGateway,
} from "@/lib/generation/gateway-client";
import { runExternalGeneration } from "@/lib/generation/external-api";
import { checkGenerationInput } from "@/lib/moderation/check";
import { requireApiUser } from "@/lib/server/api-auth";
import { getRequestAppOrigin } from "@/lib/server/request-origin";
import { parseJsonBody } from "@/lib/server/http";
import { externalImageGenerationSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(request);
    await assertUserGenerationAllowed(auth.user.id);
    const body = externalImageGenerationSchema.parse(await parseJsonBody(request));

    // 内容审核：敏感词 / AI 命中则阻断（与 WEB 相同策略，防绕过）
    const moderation = await checkGenerationInput({
      required: true,
      negativePrompt: body.negativePrompt,
      prompt: body.prompt,
      userId: auth.user.id,
    });
    if (!moderation.allowed) {
      return openAiError(Object.assign(new Error(moderation.message), { status: moderation.status ?? 400 }));
    }

    if (isGatewayEnabled()) {
      const gatewayResponse = await runExternalGenerationViaGateway({
        apiKeyId: auth.apiKey.id,
        input: {
          count: body.count,
          generationType: "text_to_image",
          model: body.model,
          moderation: body.moderation,
          negativePrompt: body.negativePrompt,
          outputCompression: body.outputCompression,
          outputFormat: body.outputFormat,
          prompt: body.prompt,
          quality: body.quality,
          seed: body.seed,
          size: body.size,
        },
        signal: request.signal,
        user: auth.user,
        endpoint: "images.generations",
        responseFormat: body.responseFormat,
      });
      if (isImageJsonKeepAliveRequest(request)) {
        return openAiImageJsonResponse(request, async () => gatewayResponse.json());
      }
      return gatewayResponse;
    }

    return await openAiImageJsonResponse(request, async () => {
      const job = await runExternalGeneration({
        apiKeyId: auth.apiKey.id,
        input: {
          count: body.count,
          generationType: "text_to_image",
          model: body.model,
          moderation: body.moderation,
          negativePrompt: body.negativePrompt,
          outputCompression: body.outputCompression,
          outputFormat: body.outputFormat,
          prompt: body.prompt,
          quality: body.quality,
          seed: body.seed,
          size: body.size,
        },
        signal: request.signal,
        user: auth.user,
      });
      const data = await formatImageGenerationData(job.images, body.responseFormat, await getRequestAppOrigin(request));

      return {
        created: unixSeconds(job.createdAt),
        data,
        generation_id: job.id,
      };
    });
  } catch (error) {
    const response = openAiError(error);
    if (isRiskEnforcementError(error) && error.retryAfterSeconds !== null) {
      response.headers.set("Retry-After", String(error.retryAfterSeconds));
    }
    return response;
  }
}
