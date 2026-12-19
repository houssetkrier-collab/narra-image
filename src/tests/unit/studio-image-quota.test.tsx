import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { StudioImageQuota } from "@/components/benefits/check-in-button";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const before = { dateKey: "2026-12-19", checkedIn: false, dailyRemaining: 0, permanentRemaining: 7 };
const claimed = { ...before, checkedIn: true, dailyRemaining: 50 };
const success = () => Response.json({ data: { checkedIn: true, rewardImages: 50, quota: claimed } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("签到成功后更早发出的余额查询不会将 50 次覆盖为 0", async () => {
  const user = userEvent.setup();
  let finish!: (value: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(success()));
  render(<StudioImageQuota initialQuota={before} />);
  await user.click(screen.getByRole("button", { name: /签到 \+50/ }));
  expect(await screen.findByText("50")).toBeInTheDocument();
  await act(async () => { finish(Response.json({ data: before })); });
  expect(screen.getByText("50")).toBeInTheDocument();
  expect(screen.getByText("7")).toBeInTheDocument();
  expect(refresh).toHaveBeenCalledTimes(1);
});

it.each(["offline", "html", "incomplete"])("签到失败 %s 提示重试，恢复后能继续签到", async (failure) => {
  const user = userEvent.setup();
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ data: before }));
  if (failure === "offline") fetchMock.mockRejectedValueOnce(new TypeError("offline"));
  else if (failure === "html") fetchMock.mockResolvedValueOnce(new Response("<html>proxy</html>", { status: 502 }));
  else fetchMock.mockResolvedValueOnce(Response.json({ data: { checkedIn: true } }));
  vi.stubGlobal("fetch", fetchMock.mockResolvedValueOnce(success()));
  render(<StudioImageQuota initialQuota={before} />);
  await user.click(screen.getByRole("button", { name: /签到 \+50/ }));
  const retry = await screen.findByRole("button", { name: /重试/ });
  expect(retry).toBeEnabled();
  expect(refresh).not.toHaveBeenCalled();
  await user.click(retry);
  await waitFor(() => expect(screen.getByRole("button", { name: /今日已签/ })).toBeDisabled());
  expect(screen.getByText("50")).toBeInTheDocument();
});
