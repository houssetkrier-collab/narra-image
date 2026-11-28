import { getImageQuota } from "@/lib/generation/daily-image-quota";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { jsonError, jsonOk } from "@/lib/server/http";

export async function GET() {
  const user = await getCurrentUserRecord();
  if (!user) return jsonError("请先登录", 401);
  const response = jsonOk(await getImageQuota(user.id));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
