import { requireAdminRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";

export async function adminRiskRequest<T>(action: (admin: Awaited<ReturnType<typeof requireAdminRecord>>) => Promise<T>) {
  let admin;
  try { admin = await requireAdminRecord(); }
  catch (error) { return jsonError(getErrorMessage(error), 403); }
  try { return jsonOk(await action(admin)); }
  catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error && error.status === 404 ? 404 : 400;
    return jsonError(getErrorMessage(error), status);
  }
}
