import { db } from "@/lib/db";
import { buildCheckInDateKey } from "@/lib/benefits/check-in";
import { DAILY_IMAGE_LIMIT } from "@/lib/generation/daily-image-policy";
import { getImageQuota } from "@/lib/generation/daily-image-quota";
import { requireCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";

export async function POST() {
  try {
    const user = await requireCurrentUserRecord();
    const now = new Date();
    const dateKey = buildCheckInDateKey(now);
    const created = await db.checkInRecord.createMany({
      data: { userId: user.id, dateKey, rewardCredits: 0, rewardImages: DAILY_IMAGE_LIMIT },
      skipDuplicates: true,
    });
    return jsonOk({
      checkedIn: created.count === 1,
      rewardImages: DAILY_IMAGE_LIMIT,
      quota: await getImageQuota(user.id, now),
    });
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
