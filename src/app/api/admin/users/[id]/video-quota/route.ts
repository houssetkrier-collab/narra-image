import { z } from "zod";

import { grantVideoQuota } from "@/lib/h3-video/quota";
import { requireAdminRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

const grantSchema = z.object({
  requestId: z.uuid(),
  amount: z.number().int().refine((v) => v !== 0 && v >= -10000 && v <= 10000, {
    message: "发放次数需为 -10000 到 10000 之间的非零整数",
  }),
  note: z.string().trim().max(120).optional().nullable(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminRecord();
    const { id } = await context.params;
    const { requestId, amount, note } = grantSchema.parse(await parseJsonBody(request));
    const result = await grantVideoQuota({
      userId: id,
      adminId: admin.id,
      amount,
      requestId,
      note,
    });
    if (result.status === "missing") return jsonError("用户不存在", 404);
    if (result.status === "conflict") return jsonError("发放请求与原记录不一致", 409);
    return jsonOk(result.quota);
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
