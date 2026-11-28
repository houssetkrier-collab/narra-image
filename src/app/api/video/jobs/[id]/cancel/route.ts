import { H3ApiError } from "@/lib/h3-video/client";
import { cancelUserH3VideoJob } from "@/lib/h3-video/service";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireCurrentUserRecord();
    const { id } = await context.params;
    const data = await cancelUserH3VideoJob(id, user.id, user.role === "ADMIN");
    return jsonOk(data);
  } catch (error) {
    if (error instanceof H3ApiError) {
      return jsonError(error.message, error.status >= 400 && error.status < 500 ? 400 : 502);
    }
    const message = getErrorMessage(error);
    return jsonError(
      message,
      message.includes("未登录") || message.includes("请先登录") ? 401 : 400,
    );
  }
}
