import "server-only";

import { GenerationStatus, type Prisma } from "@prisma/client";

export function expiredDirectFilter(now: Date) {
  return {
    localDeliveryExpiresAt: { lte: now },
    status: { in: [GenerationStatus.PENDING, GenerationStatus.PROCESSING] },
  };
}

// Claim can extend the deadline between a read and this write. Recheck it atomically.
// The settlement trigger releases the reservation when status becomes FAILED.
export async function expireDirectImageJobs(
  tx: Pick<Prisma.TransactionClient, "generationJob">,
  scope: { userId: string } | { id: string },
  now: Date,
) {
  const result = await tx.generationJob.updateMany({
    where: { ...scope, ...expiredDirectFilter(now) },
    data: { status: GenerationStatus.FAILED, completedAt: now, errorMessage: "本地下载任务已超时", lockedAt: null },
  });
  return { updated: result.count > 0, refundedCredits: 0 };
}
