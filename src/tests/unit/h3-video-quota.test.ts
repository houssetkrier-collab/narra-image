import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiRateLimitError } from "@/lib/api-errors";

const mockDb = vi.hoisted(() => ({
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mockDb }));
vi.mock("@/lib/h3-video/config", () => ({
  getH3VideoConfig: vi.fn(async () => ({ siteDailyLimit: 0, dailyLimitPerUser: 0, maxActivePerUser: 1 })),
}));

import { grantVideoQuota, reserveVideoQuota, VideoQuotaExceededError } from "@/lib/h3-video/quota";

function makeTxMock(row: {
  dailyUsed: number;
  siteDailyUsed?: number;
  permanentGranted: number;
  permanentUsed: number;
  activeCount: number;
}) {
  const queryCalls: Array<{ strings: TemplateStringsArray; values: unknown[]; sql: string }> = [];
  const createCalls: unknown[] = [];

  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      queryCalls.push({ strings, values, sql });
      if (sql.includes("pg_advisory_xact_lock")) {
        return [{ locked: 1 }];
      }
      if (sql.includes("FOR UPDATE")) {
        return [{ id: "user_1" }];
      }
      return [{ siteDailyUsed: 0, ...row }];
    }),
    videoQuotaReservation: {
      create: vi.fn(async (args: unknown) => {
        createCalls.push(args);
        return args;
      }),
    },
  } as unknown as Prisma.TransactionClient;

  return { tx, queryCalls, createCalls };
}

describe("H3 video quota reservation", () => {
  it("reserves daily quota when maxActivePerUser is 1 and excludes the current jobId", async () => {
    const { tx, queryCalls, createCalls } = makeTxMock({
      dailyUsed: 0,
      permanentGranted: 0,
      permanentUsed: 0,
      activeCount: 0,
    });

    const quota = await reserveVideoQuota(
      tx,
      "user_1",
      "job_current",
      { dailyLimitPerUser: 1, maxActivePerUser: 1 },
      new Date("2026-11-28T05:00:00.000Z"),
    );

    expect(quota.dailyUsed).toBe(1);
    expect(quota.dailyRemaining).toBe(0);
    expect(quota.totalRemaining).toBe(0);
    expect(quota.activeCount).toBe(1);
    expect(quota.maxActive).toBe(1);

    // Ensure the readVideoQuota SQL query receives excludeJobId = "job_current"
    expect(queryCalls).toHaveLength(2);
    expect(queryCalls[1].values).toContain("job_current");
    expect(createCalls).toHaveLength(1);
  });

  it("rejects with ApiRateLimitError when another active job already reaches maxActivePerUser", async () => {
    const { tx, createCalls } = makeTxMock({
      dailyUsed: 0,
      permanentGranted: 2,
      permanentUsed: 0,
      activeCount: 1,
    });

    await expect(
      reserveVideoQuota(
        tx,
        "user_1",
        "job_second",
        { dailyLimitPerUser: 1, maxActivePerUser: 1 },
        new Date("2026-11-28T05:00:00.000Z"),
      ),
    ).rejects.toThrow(ApiRateLimitError);

    expect(createCalls).toHaveLength(0);
  });

  it("rejects with VideoQuotaExceededError when both daily and permanent quotas are exhausted", async () => {
    const { tx, createCalls } = makeTxMock({
      dailyUsed: 1,
      permanentGranted: 0,
      permanentUsed: 0,
      activeCount: 0,
    });

    await expect(
      reserveVideoQuota(
        tx,
        "user_1",
        "job_over",
        { dailyLimitPerUser: 1, maxActivePerUser: 1 },
        new Date("2026-11-28T05:00:00.000Z"),
      ),
    ).rejects.toThrow(VideoQuotaExceededError);

    expect(createCalls).toHaveLength(0);
  });

  it("serializes shared site daily pool with advisory lock before user lock (pure first-come-first-served when dailyLimitPerUser=0)", async () => {
    const { tx, queryCalls, createCalls } = makeTxMock({
      dailyUsed: 2,
      siteDailyUsed: 18,
      permanentGranted: 0,
      permanentUsed: 0,
      activeCount: 0,
    });

    const quota = await reserveVideoQuota(
      tx,
      "user_1",
      "job_pool",
      { siteDailyLimit: 20, dailyLimitPerUser: 0, maxActivePerUser: 2 },
      new Date("2026-12-19T08:00:00.000Z"),
    );

    expect(queryCalls).toHaveLength(3);
    expect(queryCalls[0].sql).toContain("pg_advisory_xact_lock");
    expect(queryCalls[0].values).toContain("h3_video_site_daily:2026-12-19");
    expect(queryCalls[1].sql).toContain("FOR UPDATE");
    expect(quota.siteDailyLimit).toBe(20);
    expect(quota.siteDailyUsed).toBe(19);
    expect(quota.siteDailyRemaining).toBe(1);
    expect(quota.dailyUsed).toBe(3);
    expect(quota.dailyRemaining).toBe(1);
    expect(quota.totalRemaining).toBe(1);
    expect(createCalls).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({ dailyCount: 1, permanentCount: 0, dateKey: "2026-12-19" }),
      }),
    ]);
  });

  it("enforces tighter of siteDailyLimit and dailyLimitPerUser, and rejects with site-exhausted error when pool is empty", async () => {
    const { tx, createCalls } = makeTxMock({
      dailyUsed: 0,
      siteDailyUsed: 20,
      permanentGranted: 0,
      permanentUsed: 0,
      activeCount: 0,
    });

    await expect(
      reserveVideoQuota(
        tx,
        "user_1",
        "job_empty",
        { siteDailyLimit: 20, dailyLimitPerUser: 3, maxActivePerUser: 2 },
        new Date("2026-12-19T08:00:00.000Z"),
      ),
    ).rejects.toThrow("今日全站免费视频额度（20 次）已抢完");

    expect(createCalls).toHaveLength(0);
  });

  it("allows users with permanent quota to bypass an exhausted site daily pool without touching siteDailyUsed (Scheme A)", async () => {
    const { tx, createCalls } = makeTxMock({
      dailyUsed: 0,
      siteDailyUsed: 20,
      permanentGranted: 3,
      permanentUsed: 1,
      activeCount: 0,
    });

    const quota = await reserveVideoQuota(
      tx,
      "user_1",
      "job_perm",
      { siteDailyLimit: 20, dailyLimitPerUser: 2, maxActivePerUser: 2 },
      new Date("2026-12-19T08:00:00.000Z"),
    );

    expect(quota.siteDailyUsed).toBe(20);
    expect(quota.siteDailyRemaining).toBe(0);
    expect(quota.dailyRemaining).toBe(0);
    expect(quota.permanentRemaining).toBe(1);
    expect(quota.totalRemaining).toBe(1);
    expect(createCalls).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({ dailyCount: 0, permanentCount: 1 }),
      }),
    ]);
  });

  it("rejects with personal daily limit error when site pool still has slots but user hit dailyLimitPerUser", async () => {
    const { tx, createCalls } = makeTxMock({
      dailyUsed: 2,
      siteDailyUsed: 5,
      permanentGranted: 0,
      permanentUsed: 0,
      activeCount: 0,
    });

    await expect(
      reserveVideoQuota(
        tx,
        "user_1",
        "job_personal_cap",
        { siteDailyLimit: 20, dailyLimitPerUser: 2, maxActivePerUser: 2 },
        new Date("2026-12-19T08:00:00.000Z"),
      ),
    ).rejects.toThrow("每人每日免费 2 次已用完");

    expect(createCalls).toHaveLength(0);
  });
});

describe("H3 permanent video quota grants and deductions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects deductions exceeding current permanentRemaining to prevent hidden negative debt", async () => {
    const createMany = vi.fn();
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ id: "user_1" }])
        .mockResolvedValueOnce([{ dailyUsed: 0, permanentGranted: 2, permanentUsed: 0, activeCount: 0 }]),
      videoQuotaGrant: {
        findUnique: vi.fn().mockResolvedValue(null),
        createMany,
      },
    };
    mockDb.$transaction.mockImplementation(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx));

    const result = await grantVideoQuota({
      userId: "user_1",
      adminId: "admin_1",
      amount: -5,
      requestId: "11111111-1111-4111-8111-111111111111",
    });

    expect(result).toEqual({ status: "insufficient", remaining: 2 });
    expect(createMany).not.toHaveBeenCalled();
  });

  it("allows idempotent replay of an earlier deduction even if remaining balance is now zero", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValueOnce([{ id: "user_1" }]),
      videoQuotaGrant: {
        findUnique: vi.fn().mockResolvedValue({
          id: "22222222-2222-4222-8222-222222222222",
          userId: "user_1",
          adminId: "admin_1",
          amount: -2,
        }),
        createMany: vi.fn(),
      },
    };
    mockDb.$transaction.mockImplementation(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx));
    mockDb.$queryRaw.mockResolvedValueOnce([{ dailyUsed: 0, permanentGranted: 0, permanentUsed: 0, activeCount: 0 }]);

    const result = await grantVideoQuota({
      userId: "user_1",
      adminId: "admin_1",
      amount: -2,
      requestId: "22222222-2222-4222-8222-222222222222",
    });

    expect(result.status).toBe("ok");
    expect(result.quota?.permanentRemaining).toBe(0);
    expect(tx.videoQuotaGrant.createMany).not.toHaveBeenCalled();
  });
});
