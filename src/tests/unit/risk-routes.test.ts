// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RISK_POLICY } from "@/lib/risk/contracts";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), policy: vi.fn(), updatePolicy: vi.fn(), overview: vi.fn(), sweep: vi.fn(),
  ban: vi.fn(), clear: vi.fn(), reset: vi.fn(), exempt: vi.fn(),
}));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord: mocks.admin }));
vi.mock("@/lib/risk/policy", () => ({ getRiskPolicy: mocks.policy, updateRiskPolicy: mocks.updatePolicy }));
vi.mock("@/lib/risk/engine", () => ({ runRiskSweep: mocks.sweep }));
vi.mock("@/lib/risk/actions", () => ({
  getRiskOverview: mocks.overview, adminSetUserBan: mocks.ban, adminClearCooldown: mocks.clear,
  adminResetUserStrikes: mocks.reset, adminSetUserExempt: mocks.exempt,
}));
import { GET as policyGet, PATCH as policyPatch } from "@/app/api/admin/risk/policy/route";
import { GET as overviewGet } from "@/app/api/admin/risk/overview/route";
import { PATCH as userPatch } from "@/app/api/admin/risk/users/[id]/route";
import { PATCH as banPatch } from "@/app/api/admin/users/[id]/ban/route";
import { POST as adminSweep } from "@/app/api/admin/risk/sweep/route";
import { POST as internalSweep } from "@/app/api/internal/risk/sweep/route";

const context = () => ({ params: Promise.resolve({ id: "user" }) });
function request(body: unknown = {}, headers: HeadersInit = {}) {
  return new Request("https://app.invalid/api/admin/risk", { method: "POST", headers, body: JSON.stringify(body) });
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.admin.mockResolvedValue({ id: "admin" });
  mocks.policy.mockResolvedValue(DEFAULT_RISK_POLICY); mocks.updatePolicy.mockResolvedValue(DEFAULT_RISK_POLICY);
  mocks.ban.mockResolvedValue({ id: "user", banned: true }); mocks.sweep.mockResolvedValue({ evaluatedUsers: 0 });
});
afterEach(() => vi.unstubAllEnvs());

describe("risk admin APIs", () => {
  it("gets and validates policy patches", async () => {
    expect(await (await policyGet()).json()).toEqual({ data: { policy: DEFAULT_RISK_POLICY } });
    expect((await policyPatch(request({ windowHours: 12 }))).status).toBe(200);
    expect(mocks.updatePolicy).toHaveBeenCalledWith({ windowHours: 12 });
    mocks.updatePolicy.mockClear(); expect((await policyPatch(request({ failRateThreshold: 2 }))).status).toBe(400);
    expect(mocks.updatePolicy).not.toHaveBeenCalled();
  });
  it("passes overview filters and returns its contract", async () => {
    mocks.overview.mockResolvedValue({ users: [], events: [] });
    const response = await overviewGet(new Request("https://app.invalid/?filter=cooldown&kind=AUTO_BAN&q=test&limit=20"));
    expect(mocks.overview).toHaveBeenCalledWith({ filter: "cooldown", kind: "AUTO_BAN", q: "test", limit: 20 });
    expect(await response.json()).toEqual({ data: { users: [], events: [] } });
  });
  it.each([
    [{ action: "ban", reason: "why" }, "ban", { banned: true, reason: "why" }],
    [{ action: "unban" }, "ban", { banned: false }],
    [{ action: "clear_cooldown" }, "clear", { resetStrikes: true }],
    [{ action: "clear_cooldown", resetStrikes: false }, "clear", { resetStrikes: false }],
    [{ action: "reset_strikes" }, "reset", {}],
    [{ action: "set_exempt", exempt: true }, "exempt", { exempt: true }],
  ] as const)("dispatches admin action $0.action", async (body, method, expected) => {
    expect((await userPatch(request(body), context())).status).toBe(200);
    expect(mocks[method]).toHaveBeenCalledWith(expect.objectContaining({ userId: "user", adminId: "admin", ...expected }));
  });
  it.each([{ action: "invalid" }, { action: "set_exempt", exempt: "yes" }, { action: "ban", reason: "x".repeat(301) }])("rejects invalid action %#", async (body) => {
    expect((await userPatch(request(body), context())).status).toBe(400);
    expect(mocks.ban).not.toHaveBeenCalled(); expect(mocks.exempt).not.toHaveBeenCalled();
  });
  it("returns 404 for missing user actions", async () => {
    mocks.reset.mockRejectedValue(Object.assign(new Error("用户不存在"), { status: 404 }));
    expect((await userPatch(request({ action: "reset_strikes" }), context())).status).toBe(404);
  });
  it("preserves the existing ban response and forwards the optional reason", async () => {
    const response = await banPatch(request({ banned: true, reason: "reviewed" }), context());
    expect(await response.json()).toEqual({ data: { user: { id: "user", banned: true } } });
    expect(mocks.ban).toHaveBeenCalledWith({ userId: "user", adminId: "admin", banned: true, reason: "reviewed" });
  });
  it("runs the admin sweep", async () => {
    expect(await (await adminSweep()).json()).toEqual({ data: { evaluatedUsers: 0 } });
  });
  it("requires an administrator before reading or mutating any risk data", async () => {
    mocks.admin.mockRejectedValue(new Error("forbidden"));
    for (const call of [() => policyGet(), () => policyPatch(request()), () => overviewGet(request()), () => userPatch(request({ action: "ban" }), context()), () => adminSweep()]) {
      expect((await call()).status).toBe(403);
    }
    for (const method of [mocks.policy, mocks.updatePolicy, mocks.overview, mocks.ban, mocks.sweep]) expect(method).not.toHaveBeenCalled();
  });
});

describe("internal risk sweep authorization", () => {
  it.each([undefined, "", "wrong", "abcdé", "abcdefghij-long"])("hides the endpoint for invalid token %s", async (token) => {
    vi.stubEnv("NARRA_AUDIT_TOKEN", "abcdefghij");
    const response = await internalSweep(request({}, token === undefined ? {} : { "x-audit-token": token }));
    expect(response.status).toBe(404); expect(await response.json()).toEqual({ error: "Not Found" }); expect(mocks.sweep).not.toHaveBeenCalled();
  });
  it("fails closed when the configured token is missing", async () => {
    vi.stubEnv("NARRA_AUDIT_TOKEN", "");
    expect((await internalSweep(request({}, { "x-audit-token": "test" }))).status).toBe(404);
  });
  it("accepts a matching token with the same whitespace handling as audit", async () => {
    vi.stubEnv("NARRA_AUDIT_TOKEN", " token ");
    expect(await (await internalSweep(request({}, { "x-audit-token": " token " }))).json()).toEqual({ ok: true, evaluatedUsers: 0 });
    expect(mocks.sweep).toHaveBeenCalledTimes(1); expect(mocks.admin).not.toHaveBeenCalled();
  });
});
