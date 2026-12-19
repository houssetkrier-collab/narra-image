// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RISK_POLICY, RiskEnforcementError } from "@/lib/risk/contracts";
import { assertUserGenerationAllowed, evaluateUserRisk, recordModerationRiskEvent, runRiskSweep } from "@/lib/risk/engine";
import { adminClearCooldown, adminResetUserStrikes, adminSetUserBan, adminSetUserExempt, getRiskOverview } from "@/lib/risk/actions";
import { getRiskPolicy, updateRiskPolicy } from "@/lib/risk/policy";

const store = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  userRiskState: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn(), count: vi.fn() },
  generationJob: { findMany: vi.fn() }, contentReview: { count: vi.fn(), findMany: vi.fn() },
  riskEvent: { create: vi.fn(), createMany: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  riskPolicyConfig: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), upsert: vi.fn() },
  $queryRaw: vi.fn(), $transaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: store }));

const now = new Date("2026-11-28T12:00:00.000Z");
type Job = { id: string; userId: string; status: string; errorMessage: string | null; createdAt: Date };
type Event = { userId: string; kind: string; sourceJobId?: string; actionTaken: string; metadata?: unknown; [key: string]: unknown };
let jobs: Job[];
let events: Event[];
let user: { id: string; role: string; bannedAt: Date | null };
let state: Record<string, unknown> | null;
const policy = () => ({ ...DEFAULT_RISK_POLICY, customGuardrailKeywords: [] });
function failures(count: number, message = "NSFW nudity") {
  jobs.push(...Array.from({ length: count }, (_, index) => ({ id: `job-${jobs.length + index}`, userId: "u1", status: "FAILED", errorMessage: message, createdAt: new Date(now.getTime() - 1000 - index) })));
}
function evaluate(overrides = {}) { return evaluateUserRisk("u1", { now, policy: { ...policy(), ...overrides } }); }

beforeEach(() => {
  vi.resetAllMocks();
  jobs = []; events = []; state = null; user = { id: "u1", role: "USER", bannedAt: null };
  store.$transaction.mockImplementation(async (callback) => {
    const snapshot = structuredClone({ user, state, events });
    try { return await callback(store); }
    catch (error) { user = snapshot.user; state = snapshot.state; events = snapshot.events; throw error; }
  });
  store.$queryRaw.mockResolvedValue([]);
  store.user.findUnique.mockImplementation(async () => user);
  store.user.findUniqueOrThrow.mockImplementation(async () => user);
  store.user.update.mockImplementation(async ({ data }) => { Object.assign(user, data); return user; });
  store.userRiskState.findUnique.mockImplementation(async () => state);
  store.userRiskState.upsert.mockImplementation(async ({ create, update }) => { state = state ? { ...state, ...update } : { ...create }; return state; });
  store.userRiskState.update.mockImplementation(async ({ data }) => { state = { ...state, ...data }; return state; });
  store.generationJob.findMany.mockImplementation(async ({ where }) => jobs.filter((job) =>
    (!where.userId || job.userId === where.userId) && (!where.status || job.status === where.status) &&
    job.createdAt > where.createdAt.gt && job.createdAt <= where.createdAt.lte));
  store.contentReview.count.mockResolvedValue(0);
  store.contentReview.findMany.mockResolvedValue([]);
  store.riskEvent.create.mockImplementation(async ({ data }) => { events.push(data); return data; });
  store.riskEvent.createMany.mockImplementation(async ({ data }) => {
    let count = 0;
    for (const event of data) {
      if (event.sourceJobId != null && events.some((existing) => existing.userId === event.userId && existing.kind === event.kind && existing.sourceJobId === event.sourceJobId)) continue;
      events.push(event); count++;
    }
    return { count };
  });
  store.riskPolicyConfig.findUnique.mockResolvedValue(null);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("generation enforcement", () => {
  it("rejects bans before reading cooldown state", async () => {
    user.bannedAt = now;
    await expect(assertUserGenerationAllowed("u1", now)).rejects.toMatchObject({ code: "USER_BANNED", status: 403, message: "账号已被封禁，无法发起生成" });
    expect(store.userRiskState.findUnique).not.toHaveBeenCalled();
  });
  it("returns rounded Retry-After, ISO expiry and remaining minutes", async () => {
    state = { cooldownUntil: new Date(now.getTime() + 60_001), cooldownReason: "风险" };
    await expect(assertUserGenerationAllowed("u1", now)).rejects.toMatchObject({ code: "USER_RISK_COOLDOWN", status: 429, retryAfterSeconds: 61, cooldownUntil: "2026-11-28T12:01:00.001Z", message: expect.stringContaining("2 分钟") });
  });
  it("rounds subsecond cooldowns up to one second", async () => {
    state = { cooldownUntil: new Date(now.getTime() + 1) };
    await expect(assertUserGenerationAllowed("u1", now)).rejects.toMatchObject({ retryAfterSeconds: 1 });
  });
  it.each([null, new Date(now.getTime() - 1), now])("allows absent or expired cooldown %s", async (cooldownUntil) => {
    state = { cooldownUntil }; await expect(assertUserGenerationAllowed("u1", now)).resolves.toBeUndefined();
  });
  it("tolerates legacy test mocks without the risk delegate", async () => {
    const delegate = store.userRiskState;
    Reflect.deleteProperty(store, "userRiskState");
    try { await expect(assertUserGenerationAllowed("u1", now)).resolves.toBeUndefined(); }
    finally { Object.assign(store, { userRiskState: delegate }); }
  });
  it("does not silence database errors", async () => {
    store.user.findUnique.mockRejectedValue(new Error("database unavailable"));
    await expect(assertUserGenerationAllowed("u1", now)).rejects.toThrow("database unavailable");
  });
});

describe("risk evaluation", () => {
  it("has a zero-risk baseline", async () => {
    expect(await evaluate()).toMatchObject({ decision: "NONE", applied: false, riskScore: 0, actionableJobCount: 0, failureRate: 0 });
    expect(state).toMatchObject({ riskScore: 0, lastEvaluatedAt: now });
  });
  it.each([[1, "NONE"], [2, "WARN"], [3, "COOLDOWN"], [6, "BAN"]] as const)("uses the NSFW tier for %i refusals", async (count, decision) => {
    failures(count);
    expect(await evaluate()).toMatchObject({ nsfwRejectCount: count, decision, applied: ["BAN", "COOLDOWN"].includes(decision) });
  });
  it("excludes infrastructure errors from both failure numerator and denominator", async () => {
    failures(20, "HTTP 503 timeout"); failures(4, "invalid image");
    jobs.push({ id: "ok", userId: "u1", status: "SUCCEEDED", errorMessage: null, createdAt: new Date(now.getTime() - 1) });
    expect(await evaluate()).toMatchObject({ infraFailedCount: 20, actionableJobCount: 5, actionableFailedCount: 4, failureRate: 0.8, decision: "NONE" });
  });
  it("uses failed-job minimum rather than total jobs for high failure enforcement", async () => {
    failures(11, "invalid image");
    jobs.push({ id: "ok", userId: "u1", status: "SUCCEEDED", errorMessage: null, createdAt: new Date(now.getTime() - 1) });
    expect(await evaluate()).toMatchObject({ actionableJobCount: 12, actionableFailedCount: 11, decision: "NONE" });
  });
  it("does not enforce a failure rate below the threshold even with enough failed jobs", async () => {
    failures(12, "invalid image");
    for (let index = 0; index < 8; index++) jobs.push({ id: `ok-${index}`, userId: "u1", status: "SUCCEEDED", errorMessage: null, createdAt: new Date(now.getTime() - 1) });
    expect(await evaluate()).toMatchObject({ actionableFailedCount: 12, failureRate: 0.6, decision: "NONE" });
  });
  it("enforces high failure rate at the exact threshold", async () => {
    failures(12, "invalid image");
    for (let index = 0; index < 4; index++) jobs.push({ id: `ok-${index}`, userId: "u1", status: "SUCCEEDED", errorMessage: null, createdAt: new Date(now.getTime() - 1) });
    expect(await evaluate()).toMatchObject({ failureRate: 0.75, decision: "COOLDOWN", applied: true });
    expect(state?.cooldownUntil).toEqual(new Date(now.getTime() + 30 * 60_000));
  });
  it("prefers the NSFW cooldown duration over high failure rate", async () => {
    failures(3); failures(12, "invalid image");
    await evaluate(); expect(state?.cooldownUntil).toEqual(new Date(now.getTime() + 60 * 60_000));
  });
  it("prefers high failure rate cooldown over the NSFW warning tier", async () => {
    failures(2); failures(10, "invalid image");
    expect(await evaluate()).toMatchObject({ decision: "COOLDOWN", applied: true });
    expect(state?.cooldownUntil).toEqual(new Date(now.getTime() + 30 * 60_000));
  });
  it("honors a strike reset and strict window boundary", async () => {
    failures(6); state = { strikeResetAt: new Date(now.getTime() - 500) };
    const result = await evaluate();
    expect(result).toMatchObject({ nsfwRejectCount: 0, decision: "NONE", effectiveSince: "2026-11-28T11:59:59.500Z" });
    expect(store.contentReview.count).toHaveBeenCalledWith({ where: { userId: "u1", createdAt: { gt: state.strikeResetAt, lte: now } } });
  });
  it("uses the rolling window when the reset is older", async () => {
    state = { strikeResetAt: new Date("2025-01-01") };
    failures(6); jobs.forEach((job) => { job.createdAt = new Date(now.getTime() - 86_400_000); });
    expect(await evaluate()).toMatchObject({ effectiveSince: "2026-11-27T12:00:00.000Z", nsfwRejectCount: 0 });
  });
  it("counts moderation blocks without treating them as upstream NSFW refusals", async () => {
    store.contentReview.count.mockResolvedValue(10);
    expect(await evaluate()).toMatchObject({ moderationBlockCount: 10, nsfwRejectCount: 0, decision: "NONE", riskScore: 20 });
  });
  it("uses custom policy keywords", async () => {
    failures(3, "custom blocked content");
    expect(await evaluate({ customGuardrailKeywords: [" custom blocked "] })).toMatchObject({ decision: "COOLDOWN", nsfwRejectCount: 3 });
  });
  it.each(["disabled", "admin", "exempt", "already_banned"])("skips enforcement for %s while updating risk metrics", async (reason) => {
    failures(9);
    if (reason === "admin") user.role = "ADMIN";
    if (reason === "exempt") state = { exempt: true };
    if (reason === "already_banned") user.bannedAt = now;
    expect(await evaluate({ isEnabled: reason !== "disabled" })).toMatchObject({ skippedReason: reason, decision: "NONE", applied: false, riskScore: 100 });
    expect(store.user.update).not.toHaveBeenCalled(); expect(store.userRiskState.update).not.toHaveBeenCalled();
  });
  it("atomically bans, records source/reason and clears cooldown", async () => {
    failures(6); state = { cooldownUntil: new Date(now.getTime() + 60_000), cooldownReason: "previous" };
    await evaluate();
    expect(user.bannedAt).toEqual(now); expect(state).toMatchObject({ banSource: "AUTO_RISK", cooldownUntil: null, cooldownReason: null });
    expect(events.filter((event) => event.kind === "AUTO_BAN")).toHaveLength(1);
    await evaluate(); expect(events.filter((event) => event.kind === "AUTO_BAN")).toHaveLength(1);
  });
  it("rolls back enforcement when the audit insert fails", async () => {
    failures(6); store.riskEvent.create.mockRejectedValue(new Error("audit unavailable"));
    await expect(evaluate()).rejects.toThrow("audit unavailable");
    expect(user.bannedAt).toBeNull(); expect(state).toBeNull(); expect(events).toEqual([]);
  });
  it("deduplicates upstream signals and does not slide an active cooldown on later sweeps", async () => {
    failures(3); await evaluate(); const until = state?.cooldownUntil;
    expect(await evaluateUserRisk("u1", { now: new Date(now.getTime() + 5 * 60_000), policy: policy() })).toMatchObject({ decision: "COOLDOWN", applied: false });
    expect(state?.cooldownUntil).toEqual(until);
    expect(events.filter((event) => event.kind === "AUTO_COOLDOWN")).toHaveLength(1);
    expect(events.filter((event) => event.kind === "UPSTREAM_NSFW_REJECT")).toHaveLength(3);
  });
  it("does not reapply an expired cooldown to the same evidence", async () => {
    failures(3); await evaluate();
    expect(await evaluateUserRisk("u1", { now: new Date(now.getTime() + 3_600_001), policy: policy() })).toMatchObject({ applied: false });
    expect(events.filter((event) => event.kind === "AUTO_COOLDOWN")).toHaveLength(1);
  });
  it("does not shorten an existing longer cooldown", async () => {
    failures(3); state = { cooldownUntil: new Date(now.getTime() + 7_200_000), cooldownReason: "other" };
    expect(await evaluate()).toMatchObject({ applied: false });
    expect(store.userRiskState.update).not.toHaveBeenCalled();
  });
  it.each([3, 6])("observation mode records warnings only for %i refusals", async (count) => {
    failures(count); await evaluate({ autoActionEnabled: false }); await evaluate({ autoActionEnabled: false });
    expect(user.bannedAt).toBeNull(); expect(state?.cooldownUntil).toBeUndefined();
    expect(events.filter((event) => event.actionTaken === "WARN")).toHaveLength(1);
    expect(events.some((event) => event.kind.startsWith("AUTO_"))).toBe(false);
  });
});

describe("admin risk actions", () => {
  it("rejects self-ban before opening a transaction", async () => {
    await expect(adminSetUserBan({ userId: "u1", adminId: "u1", banned: true })).rejects.toThrow("不能封禁自己");
    expect(store.$transaction).not.toHaveBeenCalled();
  });
  it("records manual bans with the actor and reason", async () => {
    expect(await adminSetUserBan({ userId: "u1", adminId: "admin", banned: true, reason: " violation " })).toEqual({ id: "u1", banned: true });
    expect(state).toMatchObject({ banSource: "ADMIN_MANUAL", banReason: "violation", cooldownUntil: null });
    expect(events[0]).toMatchObject({ kind: "ADMIN_BAN", actorId: "admin", reason: "violation" });
  });
  it("unbans and resets history so the next sweep cannot immediately reban", async () => {
    vi.useFakeTimers(); vi.setSystemTime(now); failures(8); await evaluate();
    await adminSetUserBan({ userId: "u1", adminId: "admin", banned: false });
    expect(state).toMatchObject({ strikeResetAt: now, cooldownUntil: null, cooldownReason: null, banReason: null, banSource: null, riskScore: 0 });
    expect(await evaluate()).toMatchObject({ decision: "NONE", nsfwRejectCount: 0 });
    expect(events.some((event) => event.kind === "ADMIN_UNBAN")).toBe(true);
  });
  it("clear cooldown defaults to resetting strikes and supports preserving them", async () => {
    vi.useFakeTimers(); vi.setSystemTime(now);
    state = { cooldownUntil: now, riskScore: 50 };
    await adminClearCooldown({ userId: "u1", adminId: "admin" });
    expect(state).toMatchObject({ cooldownUntil: null, strikeResetAt: now, riskScore: 0 });
    state = { cooldownUntil: now, riskScore: 50 };
    await adminClearCooldown({ userId: "u1", adminId: "admin", resetStrikes: false });
    expect(state).toMatchObject({ cooldownUntil: null, riskScore: 50 }); expect(state?.strikeResetAt).toBeUndefined();
  });
  it("resets strikes independently", async () => {
    vi.useFakeTimers(); vi.setSystemTime(now); state = { cooldownUntil: now };
    await adminResetUserStrikes({ userId: "u1", adminId: "admin", reason: "reviewed" });
    expect(state).toMatchObject({ strikeResetAt: now, riskScore: 0, cooldownUntil: now });
    expect(events[0]).toMatchObject({ kind: "ADMIN_RESET_STRIKES", actionTaken: "RESET_STRIKES" });
  });
  it("sets and clears exemption audit fields", async () => {
    vi.useFakeTimers(); vi.setSystemTime(now);
    await adminSetUserExempt({ userId: "u1", adminId: "admin", exempt: true, reason: "trusted" });
    expect(state).toMatchObject({ exempt: true, exemptReason: "trusted", exemptById: "admin", exemptAt: now });
    await adminSetUserExempt({ userId: "u1", adminId: "admin", exempt: false });
    expect(state).toMatchObject({ exempt: false, exemptReason: null, exemptById: null, exemptAt: null });
    expect(events.map((event) => event.kind)).toEqual(["ADMIN_EXEMPT_ON", "ADMIN_EXEMPT_OFF"]);
  });
  it("rejects missing users without writing audit records", async () => {
    store.user.findUnique.mockResolvedValue(null);
    await expect(adminResetUserStrikes({ userId: "missing", adminId: "admin" })).rejects.toMatchObject({ status: 404 });
    expect(store.riskEvent.create).not.toHaveBeenCalled();
  });
  it("rolls back the manual unban and strike reset if auditing fails", async () => {
    user.bannedAt = now; state = { banSource: "AUTO_RISK", riskScore: 100 };
    store.riskEvent.create.mockRejectedValue(new Error("audit offline"));
    await expect(adminSetUserBan({ userId: "u1", adminId: "admin", banned: false })).rejects.toThrow("audit offline");
    expect(user.bannedAt).toEqual(now); expect(state).toEqual({ banSource: "AUTO_RISK", riskScore: 100 });
  });
});

describe("risk policy", () => {
  it("merges missing fields with defaults and serializes updatedAt", async () => {
    store.riskPolicyConfig.findUnique.mockResolvedValue({ nsfwBanThreshold: 10, updatedAt: now });
    expect(await getRiskPolicy()).toEqual({ ...policy(), nsfwBanThreshold: 10, updatedAt: now.toISOString() });
  });
  it("tolerates a missing policy delegate without sharing the default keyword array", async () => {
    const delegate = store.riskPolicyConfig; Reflect.deleteProperty(store, "riskPolicyConfig");
    try { const result = await getRiskPolicy(); result.customGuardrailKeywords.push("new"); expect(DEFAULT_RISK_POLICY.customGuardrailKeywords).toEqual([]); }
    finally { Object.assign(store, { riskPolicyConfig: delegate }); }
  });
  it("validates threshold ordering against the merged persisted policy", async () => {
    store.riskPolicyConfig.upsert.mockResolvedValue({});
    store.riskPolicyConfig.findUniqueOrThrow.mockResolvedValue({ ...policy(), nsfwBanThreshold: 7 });
    await expect(updateRiskPolicy({ nsfwCooldownThreshold: 8 })).rejects.toThrow("预警 ≤ 冷却 ≤ 封禁");
  });
  it("does not let explicit undefined fields bypass merged threshold validation", async () => {
    store.riskPolicyConfig.upsert.mockResolvedValue({});
    store.riskPolicyConfig.findUniqueOrThrow.mockResolvedValue(policy());
    await expect(updateRiskPolicy({ nsfwWarnThreshold: undefined, nsfwCooldownThreshold: 1 })).rejects.toThrow("预警 ≤ 冷却 ≤ 封禁");
  });
  it("rejects invalid values and unknown properties", async () => {
    await expect(updateRiskPolicy({ windowHours: 0 })).rejects.toThrow();
    await expect(updateRiskPolicy({ unknown: true } as never)).rejects.toThrow();
  });
  it("trims, deduplicates and persists policy keywords", async () => {
    const persisted = { ...policy(), updatedAt: now, id: "policy", scope: "default", createdAt: now };
    store.riskPolicyConfig.findUniqueOrThrow.mockResolvedValue(persisted);
    store.riskPolicyConfig.upsert.mockImplementation(async ({ update }) => ({ ...persisted, ...update }));
    expect(await updateRiskPolicy({ customGuardrailKeywords: [" Refusal ", "refusal"] })).toMatchObject({ customGuardrailKeywords: ["refusal"], updatedAt: now.toISOString() });
  });
});

describe("risk sweeps and audit", () => {
  it("deduplicates candidates across failed jobs and moderation reviews", async () => {
    failures(2); store.contentReview.findMany.mockResolvedValue([{ userId: "u1" }]);
    expect(await runRiskSweep({ now })).toMatchObject({ evaluatedUsers: 1, warnedUsers: 1, bannedUsers: 0 });
  });
  it("logs shared-IP clusters once per window and never enforces on IP alone", async () => {
    store.$queryRaw.mockImplementation(async (strings) => strings.join("").includes("UserIpLog") ? [{ ip: "192.0.2.1", userIds: ["u1", "u2", "u3"] }] : []);
    expect(await runRiskSweep({ now })).toMatchObject({ sharedIpAlerts: 1, evaluatedUsers: 0, bannedUsers: 0 });
    expect(await runRiskSweep({ now })).toMatchObject({ sharedIpAlerts: 0 });
    expect(events).toHaveLength(3); expect(events.every((event) => event.kind === "SHARED_IP_CLUSTER" && event.actionTaken === "WARN")).toBe(true);
    expect(store.user.update).not.toHaveBeenCalled();
    const sql = store.$queryRaw.mock.calls[0][0].join("");
    expect(sql).toContain('u."bannedAt" IS NULL'); expect(sql).toContain("u.role <> 'ADMIN'"); expect(sql).toContain("count(DISTINCT u.id)");
  });
  it("tolerates a missing legacy IP table", async () => {
    store.$queryRaw.mockRejectedValue(new Error("relation UserIpLog does not exist"));
    expect(await runRiskSweep({ now })).toMatchObject({ sharedIpAlerts: 0, evaluatedUsers: 0 });
  });
  it("moderation risk audit is non-fatal and records WARN events", async () => {
    await recordModerationRiskEvent({ userId: "u1", sourceJobId: "review" });
    expect(events[0]).toMatchObject({ kind: "MODERATION_BLOCK", severity: "WARN", actionTaken: "WARN" });
    store.riskEvent.createMany.mockRejectedValue(new Error("offline"));
    await expect(recordModerationRiskEvent({ userId: "u1" })).resolves.toBeUndefined();
  });
  it("returns overview counts after the strike reset and resolves actor emails", async () => {
    vi.useFakeTimers(); vi.setSystemTime(now); failures(3);
    store.user.findMany.mockResolvedValueOnce([{ ...user, userNo: 1, email: "u@example.com", nickname: null, riskState: { strikeResetAt: now }, generations: jobs }])
      .mockResolvedValueOnce([{ id: "admin", email: "admin@example.com" }]);
    store.user.count.mockResolvedValue(0); store.userRiskState.count.mockResolvedValue(0); store.riskEvent.count.mockResolvedValue(1);
    store.riskEvent.findMany.mockResolvedValue([{ id: "event", userId: "u1", actorId: "admin", createdAt: now, kind: "ADMIN_UNBAN", user: { userNo: 1, email: "u@example.com", nickname: null } }]);
    const result = await getRiskOverview({ filter: "banned", kind: "ADMIN_UNBAN", q: "u@example.com", limit: 999 });
    expect(result.users[0]).toMatchObject({ windowNsfwRejects: 0, windowActionableJobs: 0 });
    expect(result.events[0]).toMatchObject({ actorEmail: "admin@example.com", createdAt: now.toISOString() });
    expect(store.user.findMany.mock.calls[0][0]).toMatchObject({ take: 200 });
  });
  it("exposes typed enforcement errors", () => {
    expect(new RiskEnforcementError({ code: "USER_BANNED", status: 403, message: "banned" })).toBeInstanceOf(Error);
  });
});
