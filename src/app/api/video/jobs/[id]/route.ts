import { deleteUserH3VideoJob, getAndSyncUserH3VideoJob } from "@/lib/h3-video/service";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireCurrentUserRecord();
    const { id } = await context.params;
    const force = new URL(request.url).searchParams.get("force") === "1";
    const data = await getAndSyncUserH3VideoJob(id, user.id, user.role === "ADMIN", { forcePersistRetry: force });
    if (!data) {
      return jsonError("视频任务不存在", 404);
    }
    return jsonOk(data);
  } catch (error) {
    const message = getErrorMessage(error);
    return jsonError(
      message,
      message.includes("未登录") || message.includes("请先登录") ? 401 : 400,
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireCurrentUserRecord();
    const { id } = await context.params;
    const data = await deleteUserH3VideoJob(id, user.id, user.role === "ADMIN");
    return jsonOk(data);
  } catch (error) {
    const message = getErrorMessage(error);
    return jsonError(
      message,
      message.includes("未登录") || message.includes("请先登录") ? 401 : 400,
    );
  }
}
