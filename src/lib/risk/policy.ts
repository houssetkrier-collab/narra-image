import "server-only";

import type { RiskPolicyConfig } from "@prisma/client";
import { db } from "@/lib/db";
import {
  DEFAULT_RISK_POLICY, RISK_POLICY_SCOPE, riskPolicyPatchSchema,
  type RiskPolicy, type RiskPolicyPatch,
} from "./contracts";

function serializeRiskPolicy(row: Partial<RiskPolicyConfig> | null | undefined): RiskPolicy {
  const policy = { ...DEFAULT_RISK_POLICY, customGuardrailKeywords: [...DEFAULT_RISK_POLICY.customGuardrailKeywords] };
  if (!row) return policy;
  for (const key of Object.keys(DEFAULT_RISK_POLICY) as (keyof RiskPolicy)[]) {
    if (key !== "updatedAt" && row[key] !== undefined && row[key] !== null) {
      Object.assign(policy, { [key]: row[key] });
    }
  }
  policy.updatedAt = row.updatedAt?.toISOString() ?? null;
  policy.customGuardrailKeywords = [...policy.customGuardrailKeywords];
  return policy;
}

export async function getRiskPolicy(): Promise<RiskPolicy> {
  return serializeRiskPolicy(await db.riskPolicyConfig?.findUnique?.({ where: { scope: RISK_POLICY_SCOPE } }));
}

export async function updateRiskPolicy(patch: RiskPolicyPatch): Promise<RiskPolicy> {
  const parsed: RiskPolicyPatch = Object.fromEntries(Object.entries(riskPolicyPatchSchema.parse(patch))
    .filter(([, value]) => value !== undefined));
  // Serialize policy edits so two valid patches cannot jointly violate the tier ordering.
  return db.$transaction(async (tx) => {
    await tx.riskPolicyConfig.upsert({ where: { scope: RISK_POLICY_SCOPE }, create: {}, update: {} });
    await tx.$queryRaw`SELECT "id" FROM "RiskPolicyConfig" WHERE "scope" = ${RISK_POLICY_SCOPE} FOR UPDATE`;
    const current = await tx.riskPolicyConfig.findUniqueOrThrow({ where: { scope: RISK_POLICY_SCOPE } });
    const merged = { ...DEFAULT_RISK_POLICY, ...current, ...parsed };
    if (merged.nsfwWarnThreshold > merged.nsfwCooldownThreshold ||
      merged.nsfwCooldownThreshold > merged.nsfwBanThreshold) {
      throw new Error("阈值必须满足：预警 ≤ 冷却 ≤ 封禁");
    }
    const customGuardrailKeywords = [...new Set(merged.customGuardrailKeywords.map((word) => word.trim().toLowerCase()))];
    const row = await tx.riskPolicyConfig.upsert({
      where: { scope: RISK_POLICY_SCOPE },
      create: { ...parsed, customGuardrailKeywords },
      update: { ...parsed, customGuardrailKeywords },
    });
    return serializeRiskPolicy(row);
  });
}
