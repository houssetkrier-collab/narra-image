CREATE TABLE "ImageQuotaHold" (
    "jobId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ImageQuotaHold_pkey" PRIMARY KEY ("jobId")
);

CREATE INDEX "ImageQuotaHold_userId_createdAt_idx" ON "ImageQuotaHold"("userId", "createdAt");
CREATE INDEX "ImageQuotaHold_expiresAt_idx" ON "ImageQuotaHold"("expiresAt");
