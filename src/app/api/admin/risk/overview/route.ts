import { adminRiskRequest } from "@/lib/risk/admin-http";
import { getRiskOverview } from "@/lib/risk/actions";

export async function GET(request: Request) {
  return adminRiskRequest(async () => {
    const params = new URL(request.url).searchParams;
    return getRiskOverview({
      filter: params.get("filter") ?? undefined, kind: params.get("kind") ?? undefined,
      q: params.get("q") ?? undefined, limit: params.has("limit") ? Number(params.get("limit")) : undefined,
    });
  });
}
