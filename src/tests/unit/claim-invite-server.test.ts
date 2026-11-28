import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), lockBatch: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));

import { claimInviteFromBatch } from "@/lib/invites/claim-invite.server";

describe("公开邀请码领取", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.transaction.mockImplementation(async (fn) => fn({
      $queryRaw: mocks.lockBatch,
      inviteCode: { findFirst: mocks.findFirst, updateMany: mocks.updateMany },
    }));
  });

  it("批次关闭时不查询或发放邀请码", async () => {
    mocks.lockBatch.mockResolvedValue([{ isPublic: false }]);
    expect(await claimInviteFromBatch("batch")).toBeNull();
    expect(mocks.findFirst).not.toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("开放批次仅领取仍属于公开批次的未使用邀请码", async () => {
    mocks.lockBatch.mockResolvedValue([{ isPublic: true }]);
    mocks.findFirst.mockResolvedValue({ id: "invite", batchId: "batch", code: "TEST", note: null });
    mocks.updateMany.mockResolvedValue({ count: 1 });
    expect(await claimInviteFromBatch("batch")).toMatchObject({ code: "TEST" });
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ batch: { isPublic: true }, claimedAt: null, usedAt: null }),
    }));
  });
});
