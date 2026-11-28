import "server-only";

import { db } from "@/lib/db";

export async function claimInviteFromBatch(batchId: string) {
  for (let index = 0; index < 3; index += 1) {
    const result = await db.$transaction(async (tx) => {
      // 关闭批次时等待正在领取的事务完成，避免关闭后仍发出邀请码。
      const [batch] = await tx.$queryRaw<Array<{ isPublic: boolean }>>`
        SELECT "isPublic" FROM "InviteBatch" WHERE id = ${batchId} FOR SHARE
      `;
      if (!batch?.isPublic) return null;
      const candidate = await tx.inviteCode.findFirst({
        where: {
          batchId,
          claimedAt: null,
          usedAt: null,
          batch: {
            isPublic: true,
          },
        },
        orderBy: {
          createdAt: "asc",
        },
        select: {
          batchId: true,
          code: true,
          id: true,
          note: true,
        },
      });

      if (!candidate) {
        return null;
      }

      const updated = await tx.inviteCode.updateMany({
        where: {
          batchId,
          claimedAt: null,
          id: candidate.id,
          usedAt: null,
          batch: { isPublic: true },
        },
        data: {
          claimedAt: new Date(),
        },
      });

      if (updated.count === 0) {
        return "retry" as const;
      }

      return {
        batchId: candidate.batchId || batchId,
        code: candidate.code,
        note: candidate.note,
      };
    });

    if (result !== "retry") {
      return result;
    }
  }

  return null;
}
