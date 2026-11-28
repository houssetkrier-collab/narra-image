import { beforeEach, describe, expect, it } from "vitest";

import { resetH3UploadRateLimitForTests, tryAcquireH3UploadSlot } from "@/lib/h3-video/upload-rate-limit";

function acquire(userId: string, now: number) {
  const slot = tryAcquireH3UploadSlot(userId, now);
  if (!slot.ok) throw new Error(`Expected to acquire an upload slot: ${slot.reason}`);
  return slot;
}

describe("H3 upload rate limiter", () => {
  beforeEach(resetH3UploadRateLimitForTests);

  it("limits each user to two in-flight uploads and releases a slot only once", () => {
    const first = acquire("user-1", 0);
    const second = acquire("user-1", 0);
    expect(tryAcquireH3UploadSlot("user-1", 0)).toEqual({ ok: false, reason: "concurrency" });
    acquire("user-2", 0).release();

    first.release();
    first.release();
    const third = acquire("user-1", 1);
    expect(tryAcquireH3UploadSlot("user-1", 1)).toEqual({ ok: false, reason: "concurrency" });
    second.release();
    third.release();
  });

  it("counts accepted uploads within the last minute even after release", () => {
    for (let index = 0; index < 20; index++) {
      acquire("user-1", index * 1000).release();
    }

    expect(tryAcquireH3UploadSlot("user-1", 59_999)).toEqual({ ok: false, reason: "rate" });
    acquire("user-2", 59_999).release();
    acquire("user-1", 60_000).release();
    expect(tryAcquireH3UploadSlot("user-1", 60_999)).toEqual({ ok: false, reason: "rate" });
    acquire("user-1", 61_000).release();
  });

  it("keeps in-flight slots across a stale-entry sweep", () => {
    const first = acquire("user-1", 0);
    const second = acquire("user-1", 0);
    acquire("user-2", 60_000).release();

    expect(tryAcquireH3UploadSlot("user-1", 60_000)).toEqual({ ok: false, reason: "concurrency" });
    first.release();
    acquire("user-1", 60_000).release();
    second.release();
  });
});
