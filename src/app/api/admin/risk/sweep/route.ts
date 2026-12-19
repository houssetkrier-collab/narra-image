import { adminRiskRequest } from "@/lib/risk/admin-http";
import { runRiskSweep } from "@/lib/risk/engine";

export async function POST() {
  return adminRiskRequest(() => runRiskSweep());
}
