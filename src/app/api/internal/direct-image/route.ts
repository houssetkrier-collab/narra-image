import { z } from "zod";
import { authenticatesRelay, claimDirectImageJob, finishDirectImageJob } from "@/lib/generation/direct-image-delivery";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

const ticket = { id: z.uuid(), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) };
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim"), ...ticket }),
  z.object({ action: z.literal("complete"), ...ticket, delivered: z.number().int().min(0).max(4) }),
]);

export async function POST(request: Request) {
  if (!authenticatesRelay(request)) return jsonError("Unauthorized", 401);
  try {
    const body = bodySchema.parse(await parseJsonBody(request));
    const result = body.action === "claim"
      ? await claimDirectImageJob(body.id, body.token)
      : await finishDirectImageJob(body.id, body.token, body.delivered);
    if (!result) return jsonError("任务已使用、失效或关闭", 409);
    const response = jsonOk(result);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
