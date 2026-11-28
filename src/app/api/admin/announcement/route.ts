import { requireAdminRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";
import {
  getSiteAnnouncementConfig,
  updateSiteAnnouncementConfig,
} from "@/lib/server/site-announcement";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdminRecord();
  } catch (error) {
    return jsonError(getErrorMessage(error), 403);
  }

  try {
    const config = await getSiteAnnouncementConfig();
    return jsonOk(config, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (error) {
    return jsonError(getErrorMessage(error), 500);
  }
}

export async function PATCH(request: Request) {
  let adminId: string;
  try {
    const admin = await requireAdminRecord();
    adminId = admin.id;
  } catch (error) {
    return jsonError(getErrorMessage(error), 403);
  }

  try {
    const body = await parseJsonBody<unknown>(request);
    const updated = await updateSiteAnnouncementConfig(body, adminId);
    return jsonOk(updated);
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
