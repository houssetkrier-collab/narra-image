import { z } from "zod";

export const RISK_POLICY_SCOPE = "default" as const;

export const RISK_EVENT_KINDS = [
  "UPSTREAM_NSFW_REJECT",
  "HIGH_FAILURE_RATE",
  "MODERATION_BLOCK",
  "SHARED_IP_CLUSTER",
  "AUTO_COOLDOWN",
  "AUTO_BAN",
  "ADMIN_BAN",
  "ADMIN_UNBAN",
  "ADMIN_CLEAR_COOLDOWN",
  "ADMIN_RESET_STRIKES",
  "ADMIN_EXEMPT_ON",
  "ADMIN_EXEMPT_OFF",
] as const;

export type RiskEventKind = (typeof RISK_EVENT_KINDS)[number];

export const RISK_SEVERITIES = ["INFO", "WARN", "HIGH", "CRITICAL"] as const;
export type RiskSeverity = (typeof RISK_SEVERITIES)[number];

export const RISK_ACTIONS = [
  "NONE",
  "WARN",
  "COOLDOWN",
  "BAN",
  "UNBAN",
  "CLEAR_COOLDOWN",
  "RESET_STRIKES",
  "EXEMPT",
] as const;
export type RiskAction = (typeof RISK_ACTIONS)[number];

export const BAN_SOURCES = ["AUTO_RISK", "ADMIN_MANUAL"] as const;
export type BanSource = (typeof BAN_SOURCES)[number];

export type JobFailureCategory =
  | "nsfw_guardrail"
  | "infra_transient"
  | "client_or_other";

export type FailureClassification = {
  category: JobFailureCategory;
  matchedKeywords: string[];
};

export type RiskPolicy = {
  isEnabled: boolean;
  autoActionEnabled: boolean;
  windowHours: number;
  nsfwWarnThreshold: number;
  nsfwCooldownThreshold: number;
  nsfwCooldownMinutes: number;
  nsfwBanThreshold: number;
  failRateMinJobs: number;
  failRateThreshold: number;
  failRateCooldownMinutes: number;
  sharedIpAlertThreshold: number;
  customGuardrailKeywords: string[];
  updatedAt: string | null;
};

export const DEFAULT_RISK_POLICY: RiskPolicy = {
  isEnabled: true,
  autoActionEnabled: true,
  windowHours: 24,
  nsfwWarnThreshold: 2,
  nsfwCooldownThreshold: 3,
  nsfwCooldownMinutes: 60,
  nsfwBanThreshold: 6,
  failRateMinJobs: 12,
  failRateThreshold: 0.75,
  failRateCooldownMinutes: 30,
  sharedIpAlertThreshold: 3,
  customGuardrailKeywords: [],
  updatedAt: null,
};

export const riskPolicyPatchSchema = z
  .object({
    isEnabled: z.boolean().optional(),
    autoActionEnabled: z.boolean().optional(),
    windowHours: z.number().int().min(1).max(168).optional(),
    nsfwWarnThreshold: z.number().int().min(1).max(50).optional(),
    nsfwCooldownThreshold: z.number().int().min(1).max(100).optional(),
    nsfwCooldownMinutes: z.number().int().min(5).max(10080).optional(),
    nsfwBanThreshold: z.number().int().min(1).max(200).optional(),
    failRateMinJobs: z.number().int().min(3).max(500).optional(),
    failRateThreshold: z.number().min(0.3).max(1).optional(),
    failRateCooldownMinutes: z.number().int().min(5).max(10080).optional(),
    sharedIpAlertThreshold: z.number().int().min(2).max(50).optional(),
    customGuardrailKeywords: z
      .array(z.string().trim().min(1).max(64))
      .max(100)
      .optional(),
  })
  .strict();

export type RiskPolicyPatch = z.infer<typeof riskPolicyPatchSchema>;

export const adminUserRiskActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ban"),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("unban"),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("clear_cooldown"),
    resetStrikes: z.boolean().optional().default(true),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("reset_strikes"),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("set_exempt"),
    exempt: z.boolean(),
    reason: z.string().trim().max(300).optional(),
  }),
]);

export type AdminUserRiskAction = z.infer<typeof adminUserRiskActionSchema>;

export type RiskEvaluationSummary = {
  userId: string;
  skippedReason: "disabled" | "admin" | "exempt" | "already_banned" | null;
  effectiveSince: string;
  nsfwRejectCount: number;
  moderationBlockCount: number;
  actionableJobCount: number;
  actionableFailedCount: number;
  infraFailedCount: number;
  failureRate: number;
  riskScore: number;
  decision: "NONE" | "WARN" | "COOLDOWN" | "BAN";
  applied: boolean;
  reason: string | null;
};

export type RiskSweepResult = {
  sweptAt: string;
  policyEnabled: boolean;
  autoActionEnabled: boolean;
  evaluatedUsers: number;
  warnedUsers: number;
  cooledDownUsers: number;
  bannedUsers: number;
  sharedIpAlerts: number;
  outcomes: RiskEvaluationSummary[];
};

export type RiskOverviewUserRow = {
  userId: string;
  userNo: number;
  email: string;
  nickname: string | null;
  role: string;
  banned: boolean;
  bannedAt: string | null;
  banSource: BanSource | null;
  banReason: string | null;
  exempt: boolean;
  exemptReason: string | null;
  cooldownUntil: string | null;
  cooldownActive: boolean;
  cooldownReason: string | null;
  strikeResetAt: string | null;
  riskScore: number;
  lastEvaluatedAt: string | null;
  windowNsfwRejects: number;
  windowActionableFails: number;
  windowActionableJobs: number;
};

export type RiskEventRow = {
  id: string;
  userId: string;
  userNo: number | null;
  email: string;
  nickname: string | null;
  kind: string;
  severity: string;
  actionTaken: string;
  reason: string;
  sourceJobId: string | null;
  actorId: string | null;
  actorEmail: string | null;
  metadata: unknown;
  createdAt: string;
};

export type RiskOverviewResponse = {
  policy: RiskPolicy;
  stats: {
    bannedUsers: number;
    autoBannedUsers: number;
    activeCooldownUsers: number;
    exemptUsers: number;
    events24h: number;
    autoActions24h: number;
    nsfwRejects24h: number;
  };
  users: RiskOverviewUserRow[];
  events: RiskEventRow[];
};

export class RiskEnforcementError extends Error {
  readonly status: number;
  readonly code: "USER_BANNED" | "USER_RISK_COOLDOWN";
  readonly retryAfterSeconds: number | null;
  readonly cooldownUntil: string | null;

  constructor(params: {
    message: string;
    status: number;
    code: "USER_BANNED" | "USER_RISK_COOLDOWN";
    retryAfterSeconds?: number | null;
    cooldownUntil?: string | null;
  }) {
    super(params.message);
    this.name = "RiskEnforcementError";
    this.status = params.status;
    this.code = params.code;
    this.retryAfterSeconds = params.retryAfterSeconds ?? null;
    this.cooldownUntil = params.cooldownUntil ?? null;
  }
}

export function isRiskEnforcementError(error: unknown): error is RiskEnforcementError {
  return error instanceof RiskEnforcementError;
}
