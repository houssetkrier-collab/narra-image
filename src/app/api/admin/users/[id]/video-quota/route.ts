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
  let admin: Awaited<ReturnType<typeof requireAdminRecord>>;
  try {
    admin = await requireAdminRecord();
  } catch (error) {
    const message = getErrorMessage(error);
    const status = message.includes("请先登录") || message.includes("未登录") ? 401 : 403;
    return jsonError(message, status);
  }

  try {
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
    if (result.status === "insufficient") {
      return jsonError(
        `扣减次数超过该用户当前剩余永久视频额度（当前仅剩 ${result.remaining ?? 0} 次）`,
        400,
      );
    }
    return jsonOk(result.quota);
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
