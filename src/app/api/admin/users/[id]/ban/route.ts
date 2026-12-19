import { z } from "zod";
import { adminSetUserBan } from "@/lib/risk/actions";
import { adminRiskRequest } from "@/lib/risk/admin-http";
import { parseJsonBody } from "@/lib/server/http";

const banSchema = z.object({ banned: z.boolean(), reason: z.string().trim().max(300).optional() });

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return adminRiskRequest(async (admin) => {
    const { id } = await context.params;
    const body = banSchema.parse(await parseJsonBody(request));
    const user = await adminSetUserBan({ userId: id, adminId: admin.id, ...body });
    return { user };
  });
}
