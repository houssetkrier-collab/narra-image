ALTER TABLE "User"
    ADD COLUMN "apiRequestsPerMinute" INTEGER CHECK ("apiRequestsPerMinute" BETWEEN 1 AND 1000),
    ADD COLUMN "apiRequestsPerDay" INTEGER CHECK ("apiRequestsPerDay" BETWEEN 1 AND 100000);

ALTER TABLE "ImageQuotaReservation"
    ADD COLUMN "apiKeyId" TEXT,
    ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "ImageQuotaReservation_userId_createdAt_idx"
    ON "ImageQuotaReservation"("userId", "createdAt");
