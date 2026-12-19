import { assertUserGenerationAllowed } from "@/lib/risk/engine";
import { isRiskEnforcementError } from "@/lib/risk/contracts";
import { NextResponse } from "next/server";

import {
  formatResponsesImageGenerationPayload,
  parseResponsesGenerationInput,
} from "@/lib/external-api/responses";
import { openAiError } from "@/lib/external-api/http";
import {
  isGatewayEnabled,
  runExternalGenerationViaGateway,
} from "@/lib/generation/gateway-client";
import { runExternalGeneration } from "@/lib/generation/external-api";
import { checkGenerationInput } from "@/lib/moderation/check";
import { requireApiUser } from "@/lib/server/api-auth";
import { parseJsonBody } from "@/lib/server/http";
import { externalResponsesSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(request);
    await assertUserGenerationAllowed(auth.user.id);
    const body = externalResponsesSchema.parse(await parseJsonBody(request));
    const parsed = await parseResponsesGenerationInput(body);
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
          count: 1,
          generationType: parsed.generationType,
          model: body.model,
          moderation: parsed.moderation,
          outputCompression: parsed.outputCompression,
          outputFormat: parsed.outputFormat,
          prompt: parsed.prompt,
          quality: parsed.quality,
          size: parsed.size,
          sourceImages: parsed.sourceImages,
        },
        signal: request.signal,
        user: auth.user,
        endpoint: "responses",
        stream: Boolean(body.stream),
        toolChoice: body.tool_choice,
        tools: body.tools,
      });
      return gatewayResponse;
    }

    const createPayload = async () => {
      const job = await runExternalGeneration({
        apiKeyId: auth.apiKey.id,
        input: {
          count: 1,
          generationType: parsed.generationType,
          model: body.model,
          moderation: parsed.moderation,
          outputCompression: parsed.outputCompression,
          outputFormat: parsed.outputFormat,
          prompt: parsed.prompt,
          quality: parsed.quality,
          size: parsed.size,
          sourceImages: parsed.sourceImages,
        },
        signal: request.signal,
        user: auth.user,
      });

      const model = body.model ?? job.model;

      return await formatResponsesImageGenerationPayload({
        body,
        job,
        model,
      });
    };

    if (body.stream) {
      return openAiResponsesStream(createPayload);
    }

    return NextResponse.json(await createPayload());
  } catch (error) {
    const response = openAiError(error);
    if (isRiskEnforcementError(error) && error.retryAfterSeconds !== null) {
      response.headers.set("Retry-After", String(error.retryAfterSeconds));
    }
    return response;
  }
}

type ResponsesPayload = Awaited<ReturnType<typeof formatResponsesImageGenerationPayload>>;

function openAiResponsesStream(createPayload: () => Promise<ResponsesPayload>) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (event: string, value: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`),
        );
      };

      try {
        sendEvent("response.created", { type: "response.created" });
        const payload = await createPayload();
        payload.output.forEach((item, index) => {
          sendEvent("response.output_item.done", {
            item,
            output_index: index,
            sequence_number: index + 1,
            type: "response.output_item.done",
          });
        });
        sendEvent("response.completed", {
          response: payload,
          type: "response.completed",
        });
      } catch (error) {
        sendEvent("response.failed", {
          error: {
            message: error instanceof Error ? error.message : String(error),
            type: "invalid_request_error",
          },
          type: "response.failed",
        });
      } finally {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
