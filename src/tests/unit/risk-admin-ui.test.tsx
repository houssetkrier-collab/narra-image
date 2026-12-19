import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RiskControlCenter } from "@/components/admin/risk/risk-control-center";
import { AdminToastProvider } from "@/components/admin/ui/admin-toast-provider";
import { DEFAULT_RISK_POLICY, type RiskOverviewResponse, type RiskOverviewUserRow } from "@/lib/risk/contracts";

function row(patch: Partial<RiskOverviewUserRow>): RiskOverviewUserRow {
  return {
    userId: "user1", userNo: 101, email: "banned@example.com", nickname: "测试用户", role: "USER",
    banned: false, bannedAt: null, banSource: null, banReason: null, exempt: false, exemptReason: null,
    cooldownUntil: null, cooldownActive: false, cooldownReason: null, strikeResetAt: null,
    riskScore: 80, lastEvaluatedAt: null, windowNsfwRejects: 3, windowActionableFails: 3, windowActionableJobs: 4,
    ...patch,
  };
}
const overview: RiskOverviewResponse = {
  policy: DEFAULT_RISK_POLICY,
  stats: { bannedUsers: 12, autoBannedUsers: 8, activeCooldownUsers: 4, exemptUsers: 2, events24h: 30, autoActions24h: 9, nsfwRejects24h: 15 },
  users: [
    row({ banned: true, banSource: "AUTO_RISK", banReason: "连续违规" }),
    row({ userId: "user2", userNo: 102, email: "cool@example.com", cooldownActive: true, cooldownUntil: new Date(Date.now() + 3_600_000).toISOString() }),
    row({ userId: "admin", userNo: 1, email: "admin@example.com", role: "ADMIN", exempt: true }),
  ],
  events: [{ id: "event1", userId: "user1", userNo: 101, email: "banned@example.com", nickname: "测试用户", kind: "AUTO_BAN", severity: "CRITICAL", actionTaken: "BAN", reason: "连续违规", sourceJobId: "job1", actorId: null, actorEmail: null, metadata: { count: 6 }, createdAt: "2026-11-28T10:00:00Z" }],
};
const fetchMock = vi.fn();
function ok(data: unknown) { return { ok: true, json: async () => ({ data }) }; }
function mount() { render(<AdminToastProvider><RiskControlCenter initialData={overview} adminId="admin" /></AdminToastProvider>); }
function userRow(email: string) { return within(screen.getByText(email).closest("tr")!); }

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes("/policy")) return ok({ policy: DEFAULT_RISK_POLICY });
    if (url.includes("/sweep")) return ok({ evaluatedUsers: 10, warnedUsers: 2, cooledDownUsers: 1, bannedUsers: 1, sharedIpAlerts: 3 });
    return ok(overview);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("Risk Control v2 管理工作区", () => {
  it("展示四项 KPI、窗口统计与管理员保护", () => {
    mount();
    const summary = within(screen.getByLabelText("风控概览"));
    expect(summary.getAllByRole("article")).toHaveLength(4);
    expect(summary.getByText("12")).toBeInTheDocument();
    expect(summary.getByText("其中自动封禁 8 人")).toBeInTheDocument();
    expect(summary.getByText("上游涉黄拒稿 15 次")).toBeInTheDocument();
    expect(userRow("banned@example.com").getByText("涉黄拒稿 3 次 · 失败率 75%")).toBeInTheDocument();
    expect(userRow("admin@example.com").queryByRole("button", { name: "封禁" })).not.toBeInTheDocument();
  });

  it.each([
    ["banned@example.com", "解封并清零", { action: "unban", reason: "复核通过" }, "user1"],
    ["cool@example.com", "解除冷却", { action: "clear_cooldown", resetStrikes: true, reason: "复核通过" }, "user2"],
    ["cool@example.com", "白名单", { action: "set_exempt", exempt: true, reason: "复核通过" }, "user2"],
    ["admin@example.com", "移出白名单", { action: "set_exempt", exempt: false, reason: "复核通过" }, "admin"],
    ["cool@example.com", "封禁", { action: "ban", reason: "复核通过" }, "user2"],
    ["cool@example.com", "清零计数", { action: "reset_strikes", reason: "复核通过" }, "user2"],
  ])("%s 的 %s 使用后端契约并刷新", async (email, label, payload, id) => {
    const user = userEvent.setup(); mount();
    await user.click(userRow(email as string).getByRole("button", { name: label as string }));
    expect(fetchMock).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("操作原因（选填）"), "复核通过");
    await user.click(screen.getByRole("button", { name: "确认执行" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/admin/risk/users/${id}`, expect.objectContaining({ method: "PATCH", body: JSON.stringify(payload) })));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/risk/overview", expect.anything());
  });

  it("阻止逆序策略阈值，合法值按严格 schema 保存并切换观察模式", async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole("tab", { name: "自动风控策略" }));
    fireEvent.change(screen.getByLabelText("涉黄拒稿警告阈值（次）"), { target: { value: "4" } });
    await user.click(screen.getByRole("button", { name: "保存风控策略" }));
    expect(screen.getByRole("alert")).toHaveTextContent("警告阈值 ≤ 冷却阈值 ≤ 封禁阈值");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("涉黄拒稿警告阈值（次）"), { target: { value: "2" } });
    await user.click(screen.getByRole("switch", { name: "启用自动处置" }));
    await user.type(screen.getByLabelText("自定义上游拒稿关键词"), "unsafe, unsafe\nblocked");
    await user.click(screen.getByRole("button", { name: "保存风控策略" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/risk/policy", expect.objectContaining({ method: "PATCH" })));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ autoActionEnabled: false, customGuardrailKeywords: ["unsafe", "blocked"] });
    expect(body).not.toHaveProperty("updatedAt");
  });

  it("手动巡检展示结果并刷新概览", async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole("button", { name: "立即执行风控巡检" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/risk/sweep", expect.objectContaining({ method: "POST" }));
    expect(await screen.findByText("巡检 10 人 · 警告 2 · 冷却 1 · 封禁 1 · 共享 IP 告警 3")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/risk/overview", expect.anything());
  });

  it("使用服务端搜索 #userNo 并筛选用户", async () => {
    const user = userEvent.setup(); mount();
    await user.type(screen.getByRole("searchbox", { name: "搜索风控用户" }), "#102");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("q=102"), expect.anything()));
    await user.click(screen.getByRole("button", { name: "冷却中" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("filter=cooldown"), expect.anything()));
  });

  it("审计流水显示执行者和可展开证据", async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole("tab", { name: "风控审计流水" }));
    expect(screen.getByText("执行者：系统自动")).toBeInTheDocument();
    await user.click(screen.getByText("查看证据摘要"));
    expect(screen.getByText("来源任务：job1")).toBeVisible();
    await user.selectOptions(screen.getByRole("combobox", { name: "事件类型" }), "AUTO_BAN");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("kind=AUTO_BAN"), expect.anything()));
  });

  it("操作失败保留弹窗并展示错误", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "无法处置账号" }) });
    const user = userEvent.setup(); mount();
    await user.click(userRow("banned@example.com").getByRole("button", { name: "解封并清零" }));
    await user.click(screen.getByRole("button", { name: "确认执行" }));
    expect(await within(screen.getByRole("dialog")).findByText("无法处置账号")).toBeInTheDocument();
  });
});
