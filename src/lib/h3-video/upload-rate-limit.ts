import "server-only";

const UPLOAD_LIMIT = 20;
const CONCURRENCY_LIMIT = 2;
const WINDOW_MS = 60_000;

type UploadEntry = { timestamps: number[]; inFlight: number };
const uploadsByUser = new Map<string, UploadEntry>();
let nextSweep = 0;

export function tryAcquireH3UploadSlot(
  userId: string,
  now = Date.now(),
): { ok: true; release: () => void } | { ok: false; reason: "rate" | "concurrency" } {
  const cutoff = now - WINDOW_MS;
  if (now >= nextSweep) {
    for (const [id, entry] of uploadsByUser) {
      if (entry.inFlight === 0 && entry.timestamps.every((time) => time <= cutoff)) {
        uploadsByUser.delete(id);
      }
    }
    nextSweep = now + WINDOW_MS;
  }

  const entry = uploadsByUser.get(userId) ?? { timestamps: [], inFlight: 0 };
  if (entry.inFlight >= CONCURRENCY_LIMIT) return { ok: false, reason: "concurrency" };

  entry.timestamps = entry.timestamps.filter((time) => time > cutoff);
  if (entry.timestamps.length >= UPLOAD_LIMIT) return { ok: false, reason: "rate" };

  entry.timestamps.push(now);
  entry.inFlight++;
  uploadsByUser.set(userId, entry);

  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      entry.inFlight--;
    },
  };
}

export function resetH3UploadRateLimitForTests() {
  uploadsByUser.clear();
  nextSweep = 0;
}
