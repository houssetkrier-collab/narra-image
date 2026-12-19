import { adminRiskRequest } from "@/lib/risk/admin-http";
import { adminClearCooldown, adminResetUserStrikes, adminSetUserBan, adminSetUserExempt } from "@/lib/risk/actions";
import { adminUserRiskActionSchema } from "@/lib/risk/contracts";
import { parseJsonBody } from "@/lib/server/http";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return adminRiskRequest(async (admin) => {
    const { id } = await context.params;
    const body = adminUserRiskActionSchema.parse(await parseJsonBody(request));
    const input = { userId: id, adminId: admin.id, reason: body.reason };
    switch (body.action) {
      case "ban": return { user: await adminSetUserBan({ ...input, banned: true }) };
      case "unban": return { user: await adminSetUserBan({ ...input, banned: false }) };
      case "clear_cooldown": return { user: await adminClearCooldown({ ...input, resetStrikes: body.resetStrikes }) };
      case "reset_strikes": return { user: await adminResetUserStrikes(input) };
      case "set_exempt": return { user: await adminSetUserExempt({ ...input, exempt: body.exempt }) };
    }
  });
}
