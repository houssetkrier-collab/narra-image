CREATE TABLE "RiskPolicyConfig" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'default',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "autoActionEnabled" BOOLEAN NOT NULL DEFAULT true,
    "windowHours" INTEGER NOT NULL DEFAULT 24,
    "nsfwWarnThreshold" INTEGER NOT NULL DEFAULT 2,
    "nsfwCooldownThreshold" INTEGER NOT NULL DEFAULT 3,
    "nsfwCooldownMinutes" INTEGER NOT NULL DEFAULT 60,
    "nsfwBanThreshold" INTEGER NOT NULL DEFAULT 6,
    "failRateMinJobs" INTEGER NOT NULL DEFAULT 12,
    "failRateThreshold" DOUBLE PRECISION NOT NULL DEFAULT 0.75,
    "failRateCooldownMinutes" INTEGER NOT NULL DEFAULT 30,
    "sharedIpAlertThreshold" INTEGER NOT NULL DEFAULT 3,
    "customGuardrailKeywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RiskPolicyConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UserRiskState" (
    "userId" TEXT NOT NULL,
    "exempt" BOOLEAN NOT NULL DEFAULT false,
    "exemptReason" TEXT,
    "exemptById" TEXT,
    "exemptAt" TIMESTAMP(3),
    "cooldownUntil" TIMESTAMP(3),
    "cooldownReason" TEXT,
    "banReason" TEXT,
    "banSource" TEXT,
    "strikeResetAt" TIMESTAMP(3),
    "riskScore" INTEGER NOT NULL DEFAULT 0,
    "lastEvaluatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UserRiskState_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "RiskEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "actionTaken" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "sourceJobId" TEXT,
    "actorId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RiskEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RiskPolicyConfig_scope_key" ON "RiskPolicyConfig"("scope");
CREATE INDEX "UserRiskState_cooldownUntil_idx" ON "UserRiskState"("cooldownUntil");
CREATE INDEX "UserRiskState_exempt_idx" ON "UserRiskState"("exempt");
CREATE UNIQUE INDEX "RiskEvent_userId_kind_sourceJobId_key" ON "RiskEvent"("userId", "kind", "sourceJobId");
CREATE INDEX "RiskEvent_createdAt_idx" ON "RiskEvent"("createdAt" DESC);
CREATE INDEX "RiskEvent_userId_createdAt_idx" ON "RiskEvent"("userId", "createdAt" DESC);
CREATE INDEX "RiskEvent_kind_createdAt_idx" ON "RiskEvent"("kind", "createdAt" DESC);
ALTER TABLE "UserRiskState" ADD CONSTRAINT "UserRiskState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RiskEvent" ADD CONSTRAINT "RiskEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
