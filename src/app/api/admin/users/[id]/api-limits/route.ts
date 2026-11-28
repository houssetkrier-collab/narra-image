import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdminRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

const apiLimitsSchema = z.object({
  requestsPerMinute: z.number().int().min(1).max(1000).nullable(),
  requestsPerDay: z.number().int().min(1).max(100000).nullable(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requireAdminRecord();
    const { id } = await context.params;
    const limits = apiLimitsSchema.parse(await parseJsonBody(request));
    const updated = await db.user.updateMany({
      where: { id },
      data: { apiRequestsPerMinute: limits.requestsPerMinute, apiRequestsPerDay: limits.requestsPerDay },
    });
    if (updated.count === 0) return jsonError("用户不存在", 404);
    return jsonOk(limits);
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
