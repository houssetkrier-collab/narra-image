import { adminRiskRequest } from "@/lib/risk/admin-http";
import { riskPolicyPatchSchema } from "@/lib/risk/contracts";
import { getRiskPolicy, updateRiskPolicy } from "@/lib/risk/policy";
import { parseJsonBody } from "@/lib/server/http";

export async function GET() {
  return adminRiskRequest(async () => ({ policy: await getRiskPolicy() }));
}

export async function PATCH(request: Request) {
  return adminRiskRequest(async () => ({ policy: await updateRiskPolicy(riskPolicyPatchSchema.parse(await parseJsonBody(request))) }));
}
