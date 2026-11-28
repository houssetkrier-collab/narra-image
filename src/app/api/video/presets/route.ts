import { filterAllowedH3Presets, H3_DEFAULT_PRESETS } from "@/lib/h3-video/catalog";
import { fetchH3Presets } from "@/lib/h3-video/client";
import { getH3VideoConfig } from "@/lib/h3-video/config";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireCurrentUserRecord();
    const isAdmin = user.role === "ADMIN";
    const config = await getH3VideoConfig();

    if (!config.enabled && !isAdmin) {
      return jsonOk({
        configured: Boolean(config.cardCode),
        enabled: false,
        presets: H3_DEFAULT_PRESETS,
        r2Configured: Boolean(config.r2),
        source: "fallback" as const,
      });
    }

    const result = await fetchH3Presets(config.baseUrl, config.cardCode).catch(() => ({
      presets: H3_DEFAULT_PRESETS,
      source: "fallback" as const,
    }));

    return jsonOk({
      configured: Boolean(config.cardCode),
      enabled: config.enabled,
      presets: filterAllowedH3Presets(result.presets),
      r2Configured: Boolean(config.r2),
      source: result.source,
    });
  } catch (error) {
    const message = getErrorMessage(error);
    return jsonError(message, message.includes("未登录") || message.includes("请先登录") ? 401 : 500);
  }
}
