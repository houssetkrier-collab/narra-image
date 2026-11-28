import { z } from "zod";
import { db } from "@/lib/db";
import { getImageQuota } from "@/lib/generation/daily-image-quota";
import { requireAdminRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

const grantSchema = z.object({
  requestId: z.uuid(),
  amount: z.number().int().min(1).max(100000),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminRecord();
    const { id } = await context.params;
    const { requestId, amount } = grantSchema.parse(await parseJsonBody(request));
    const result = await db.$transaction(async (tx) => {
      const [user] = await tx.$queryRaw<[{ id: string }]>`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
      if (!user) return "missing";
      const grant = await tx.imageQuotaGrant.createMany({
        data: { id: requestId, userId: id, adminId: admin.id, amount },
        skipDuplicates: true,
      });
      if (grant.count === 1) return "ok";
      const existing = await tx.imageQuotaGrant.findUnique({ where: { id: requestId } });
      return existing?.userId === id && existing.adminId === admin.id && existing.amount === amount ? "ok" : "conflict";
    });
    if (result === "missing") return jsonError("用户不存在", 404);
    if (result === "conflict") return jsonError("发放请求与原记录不一致", 409);
    return jsonOk(await getImageQuota(id));
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
