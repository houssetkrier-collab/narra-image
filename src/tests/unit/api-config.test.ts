import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { assertApiRateLimit, getEnabledApiConfig } from "@/lib/api-config";

const upsert = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { apiConfig: { upsert } } }));

const config = { requestsPerMinute: 4, requestsPerDay: 50 };
const input = { userId: "usr", apiKeyId: "key", jobId: "current", now: new Date("2026-11-20T10:00:00Z") };

function transaction(limits: [number | null, number | null], usage: [number, number]) {
  const query = vi.fn().mockResolvedValue([{ minute: usage[0], day: usage[1] }]);
  const tx = {
    user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ apiRequestsPerMinute: limits[0], apiRequestsPerDay: limits[1] }) },
    $queryRaw: query,
  } as unknown as Prisma.TransactionClient;
  return { tx, query };
}

describe("API 请求上限", () => {
  it("默认按 Key 检查全站的分钟和每日上限", async () => {
    const { tx, query } = transaction([null, null], [3, 49]);
    await expect(assertApiRateLimit(tx, config, input)).resolves.toBeUndefined();
    expect(query.mock.calls[0]).toEqual(expect.arrayContaining(["usr", "key", false, "current"]));
    await expect(assertApiRateLimit(transaction([null, null], [4, 4]).tx, config, input)).rejects.toThrow(/每个 API Key\s*每分钟最多 4 次/);
  });

  it("允许账号覆写，并分别决定每个窗口的统计范围", async () => {
    const { tx, query } = transaction([10, null], [9, 49]);
    await expect(assertApiRateLimit(tx, config, input)).resolves.toBeUndefined();
    expect(query.mock.calls[0]).toEqual(expect.arrayContaining(["usr", "key", true, false]));
    await expect(assertApiRateLimit(transaction([10, 120], [5, 120]).tx, config, input)).rejects.toThrow("此账号的所有 API Key 合计每天最多 120 次");
  });

  it("全站关闭时拒绝 API 请求", async () => {
    upsert.mockResolvedValueOnce({ ...config, isEnabled: false });
    await expect(getEnabledApiConfig()).rejects.toThrow("站点 API 当前已关闭");
  });
});
