import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";
import { getPublicSiteAnnouncement } from "@/lib/server/site-announcement";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const announcement = await getPublicSiteAnnouncement();
    return jsonOk(announcement, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (error) {
    return jsonError(getErrorMessage(error), 500);
  }
}
