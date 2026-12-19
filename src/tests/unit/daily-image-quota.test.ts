import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { beijingDayStart, DailyImageLimitError, reserveImageQuota } from "@/lib/generation/daily-image-quota";

vi.mock("@/lib/db", () => ({ db: {} }));

function transaction(checkedIn: boolean, dailyUsed: number, permanentRemaining: number, active = 0) {
  const create = vi.fn();
  const query = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ checkedIn, dailyUsed, permanentRemaining, active }]);
  const client = { $queryRaw: query, imageQuotaReservation: { create } } as unknown as Prisma.TransactionClient;
  return { client, create, query };
}

describe("生图额度", () => {
  const now = new Date("2026-11-19T16:00:00Z");

  it("在北京时间零点切换签到日期", () => {
    expect(beijingDayStart(new Date(now.getTime() - 1)).toISOString()).toBe("2026-11-18T16:00:00.000Z");
    expect(beijingDayStart(now).toISOString()).toBe(now.toISOString());
  });

  it("先占签到次数，再占永久次数，两部分在同一条记录中", async () => {
    const tx = transaction(true, 49, 5);
    await reserveImageQuota(tx.client, "user", 3, "job", { now });
    expect(tx.create).toHaveBeenCalledWith({ data: {
      userId: "user", jobId: "job", dateKey: "2026-11-20", dailyCount: 1, permanentCount: 2, expiresAt: null, apiKeyId: null, createdAt: now,
    } });
    expect(tx.query.mock.calls[0][0].join(" ")).toContain("FOR UPDATE");
  });

  it("未签到时仍然能使用永久次数", async () => {
    const tx = transaction(false, 0, 1);
    await reserveImageQuota(tx.client, "user", 1, "job");
    expect(tx.create).toHaveBeenCalledWith({ data: expect.objectContaining({ dailyCount: 0, permanentCount: 1 }) });
  });

  it("直传超时后先结算并重新读取额度，允许继续使用释放的名额", async () => {
    const tx = transaction(true, 50, 0, 2);
    const expire = vi.fn().mockResolvedValue({ count: 1 });
    Object.assign(tx.client, { generationJob: { updateMany: expire } });
    tx.query.mockReset().mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ checkedIn: true, active: 2, dailyUsed: 50, permanentRemaining: 0, expiredDirect: true }])
      .mockResolvedValueOnce([{ checkedIn: true, active: 1, dailyUsed: 49, permanentRemaining: 0, expiredDirect: false }]);
    await reserveImageQuota(tx.client, "user", 1, "new-job", { now });
    expect(expire).toHaveBeenCalledWith({
      where: { userId: "user", localDeliveryExpiresAt: { lte: now }, status: { in: ["PENDING", "PROCESSING"] } },
      data: expect.objectContaining({ status: "FAILED", completedAt: now, lockedAt: null }),
    });
    expect(expire).toHaveBeenCalledBefore(tx.create);
    expect(tx.create).toHaveBeenCalledWith({ data: expect.objectContaining({ dailyCount: 1, permanentCount: 0 }) });
  });

  it("次数不足或任务达到并发上限时拒绝整个请求", async () => {
    const noBalance = transaction(false, 0, 0);
    await expect(reserveImageQuota(noBalance.client, "user", 1, "job")).rejects.toBeInstanceOf(DailyImageLimitError);
    expect(noBalance.create).not.toHaveBeenCalled();
    const busy = transaction(true, 2, 100, 2);
    await expect(reserveImageQuota(busy.client, "user", 1, "job")).rejects.toMatchObject({ status: 429 });
  });
});
