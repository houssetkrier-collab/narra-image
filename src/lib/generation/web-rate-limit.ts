import "server-only";

const LIMIT = 5;
const WINDOW_MS = 60_000;
const requests = new Map<string, number[]>();
let nextSweep = 0;

export function consumeWebGenerationRequest(userId: string, now = Date.now()): boolean {
  const cutoff = now - WINDOW_MS;
  if (now >= nextSweep) {
    for (const [id, times] of requests) {
      if (times[times.length - 1] <= cutoff) requests.delete(id);
    }
    nextSweep = now + WINDOW_MS;
  }

  const times = (requests.get(userId) ?? []).filter((time) => time > cutoff);
  if (times.length >= LIMIT) return false;
  times.push(now);
  requests.set(userId, times);
  return true;
}
