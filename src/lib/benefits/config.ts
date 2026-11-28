import "server-only";

import { db } from "@/lib/db";
import { DAILY_IMAGE_LIMIT } from "@/lib/generation/daily-image-policy";
import { getImageQuota } from "@/lib/generation/daily-image-quota";
import { buildCheckInDateKey } from "@/lib/benefits/check-in";

export const DEFAULT_CHECK_IN_REWARD = 50;
const DEFAULT_SCOPE = "default";

export async function getBenefitConfig() {
  const config = await db.benefitConfig.findUnique({
    where: { scope: DEFAULT_SCOPE },
  });

  return {
    autoApproveShowcase: config?.autoApproveShowcase ?? false,
    checkInReward: config?.checkInReward ?? DEFAULT_CHECK_IN_REWARD,
  };
}

export async function updateBenefitConfig(data: {
  autoApproveShowcase?: boolean;
  checkInReward?: number;
}) {
  return db.benefitConfig.upsert({
    where: { scope: DEFAULT_SCOPE },
    update: data,
    create: {
      ...data,
      scope: DEFAULT_SCOPE,
    },
  });
}

export async function isAutoApproveShowcase() {
  const config = await getBenefitConfig();
  return config.autoApproveShowcase;
}

export async function getCheckInSummary(userId: string | null) {
  const quota = userId ? await getImageQuota(userId) : {
    dateKey: buildCheckInDateKey(new Date()),
    checkedIn: false,
    dailyRemaining: 0,
    permanentRemaining: 0,
  };
  return { checkInReward: DAILY_IMAGE_LIMIT, checkedInToday: quota.checkedIn, dateKey: quota.dateKey, quota };
}
