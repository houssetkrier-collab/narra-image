import { assertUserGenerationAllowed } from "@/lib/risk/engine";
import { isRiskEnforcementError } from "@/lib/risk/contracts";
import { NextResponse } from "next/server";

import { parseChatGenerationInput } from "@/lib/external-api/chat";
import { openAiChatStream, openAiError, unixSeconds } from "@/lib/external-api/http";
import { formatImageGenerationData } from "@/lib/external-api/images";
import {
  isGatewayEnabled,
  runExternalGenerationViaGateway,
} from "@/lib/generation/gateway-client";
import { runExternalGeneration } from "@/lib/generation/external-api";
import { checkGenerationInput } from "@/lib/moderation/check";
import { requireApiUser } from "@/lib/server/api-auth";
import { getRequestAppOrigin } from "@/lib/server/request-origin";
import { parseJsonBody } from "@/lib/server/http";
import { externalChatCompletionSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(request);
    await assertUserGenerationAllowed(auth.user.id);
    const body = externalChatCompletionSchema.parse(await parseJsonBody(request));

    const parsed = await parseChatGenerationInput(body);
    const moderation = await checkGenerationInput({
      userId: auth.user.id,
      prompt: parsed.prompt,
      required: true,
      references: async () => parsed.sourceImages.map((image) => image.data),
    });
    if (!moderation.allowed) {
      return openAiError(Object.assign(new Error(moderation.message), { status: moderation.status ?? 400 }));
    }

    if (isGatewayEnabled()) {
      const gatewayResponse = await runExternalGenerationViaGateway({
        apiKeyId: auth.apiKey.id,
        input: {
          count: body.n ?? 1,
          generationType:
            parsed.sourceImages.length > 0 ? "image_to_image" : "text_to_image",
          model: body.model,
          moderation: "auto",
          outputCompression: null,
          outputFormat: "png",
          prompt: parsed.prompt,
          quality: body.quality ?? "auto",
          size: body.size ?? "auto",
          sourceImages: parsed.sourceImages,
        },
        signal: request.signal,
        user: auth.user,
        endpoint: "chat.completions",
        stream: Boolean(body.stream),
      });
      return gatewayResponse;
    }

    const job = await runExternalGeneration({
      apiKeyId: auth.apiKey.id,
      input: {
        count: body.n ?? 1,
        generationType: parsed.sourceImages.length > 0 ? "image_to_image" : "text_to_image",
        model: body.model,
        moderation: "auto",
        outputCompression: null,
        outputFormat: "png",
        prompt: parsed.prompt,
        quality: body.quality ?? "auto",
        size: body.size ?? "auto",
        sourceImages: parsed.sourceImages,
      },
      signal: request.signal,
      user: auth.user,
    });

    const images = await formatImageGenerationData(job.images, "url", await getRequestAppOrigin(request));
    const imageMarkdown = images
      .map((image, index) => `![image-${index + 1}](${image.url})\n${image.url}`)
      .join("\n\n");
    const content = `生成完成。\n\n${imageMarkdown}`;
    const created = unixSeconds(job.createdAt);
    const id = `chatcmpl_${job.id}`;
    const model = body.model ?? job.model;

    if (body.stream) {
      return openAiChatStream({
        content,
        created,
        generationId: job.id,
        id,
        model,
      });
    }

    return NextResponse.json({
      choices: [
        {
          finish_reason: "stop",
          index: 0,
          message: {
            content,
            role: "assistant",
          },
        },
      ],
      created,
      generation_id: job.id,
      id,
      model,
      object: "chat.completion",
      usage: {
        completion_tokens: 0,
        prompt_tokens: 0,
        total_tokens: 0,
      },
    });
  } catch (error) {
    const response = openAiError(error);
    if (isRiskEnforcementError(error) && error.retryAfterSeconds !== null) {
      response.headers.set("Retry-After", String(error.retryAfterSeconds));
    }
    return response;
  }
}
