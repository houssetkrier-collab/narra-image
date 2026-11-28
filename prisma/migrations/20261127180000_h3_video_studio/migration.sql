-- CreateTable
CREATE TABLE "H3VideoConfig" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "baseUrl" TEXT NOT NULL DEFAULT 'https://h3.example.invalid',
    "cardCodeEncrypted" TEXT,
    "dailyLimitPerUser" INTEGER NOT NULL DEFAULT 0,
    "maxActivePerUser" INTEGER NOT NULL DEFAULT 1,
    "r2Endpoint" TEXT NOT NULL DEFAULT '',
    "r2Bucket" TEXT NOT NULL DEFAULT '',
    "r2PublicBaseUrl" TEXT NOT NULL DEFAULT '',
    "r2AccessKeyId" TEXT NOT NULL DEFAULT '',
    "r2SecretAccessKeyEncrypted" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "H3VideoConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoQuotaGrant" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoQuotaGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoQuotaReservation" (
    "jobId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "dailyCount" INTEGER NOT NULL,
    "permanentCount" INTEGER NOT NULL,
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoQuotaReservation_pkey" PRIMARY KEY ("jobId")
);

-- CreateTable
CREATE TABLE "H3VideoJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientRequestId" TEXT NOT NULL,
    "h3JobId" INTEGER,
    "modeKind" TEXT NOT NULL,
    "modeName" TEXT NOT NULL,
    "modeLabel" TEXT NOT NULL DEFAULT '',
    "prompt" TEXT NOT NULL DEFAULT '',
    "width" INTEGER,
    "height" INTEGER,
    "seconds" INTEGER,
    "samplerSteps" INTEGER,
    "interpolate" BOOLEAN,
    "assetSummaryJson" JSONB,
    "status" TEXT NOT NULL DEFAULT 'submitting',
    "progressText" TEXT NOT NULL DEFAULT '',
    "errorMessage" TEXT,
    "hasUpstreamVideo" BOOLEAN NOT NULL DEFAULT false,
    "hasUpstreamPoster" BOOLEAN NOT NULL DEFAULT false,
    "storageBackend" TEXT NOT NULL DEFAULT 'upstream',
    "r2VideoKey" TEXT,
    "r2VideoUrl" TEXT,
    "r2PosterKey" TEXT,
    "r2PosterUrl" TEXT,
    "persistError" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "H3VideoJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "H3VideoConfig_scope_key" ON "H3VideoConfig"("scope");

-- CreateIndex
CREATE INDEX "VideoQuotaGrant_userId_idx" ON "VideoQuotaGrant"("userId");

-- CreateIndex
CREATE INDEX "VideoQuotaReservation_userId_dateKey_idx" ON "VideoQuotaReservation"("userId", "dateKey");

-- CreateIndex
CREATE INDEX "VideoQuotaReservation_userId_releasedAt_idx" ON "VideoQuotaReservation"("userId", "releasedAt");

-- CreateIndex
CREATE UNIQUE INDEX "H3VideoJob_clientRequestId_key" ON "H3VideoJob"("clientRequestId");

-- CreateIndex
CREATE INDEX "H3VideoJob_userId_createdAt_idx" ON "H3VideoJob"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "H3VideoJob_status_updatedAt_idx" ON "H3VideoJob"("status", "updatedAt");

-- AddForeignKey
ALTER TABLE "VideoQuotaGrant" ADD CONSTRAINT "VideoQuotaGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoQuotaReservation" ADD CONSTRAINT "VideoQuotaReservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "H3VideoJob" ADD CONSTRAINT "H3VideoJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
