-- Add site-wide daily shared video quota pool limit to H3VideoConfig
ALTER TABLE "H3VideoConfig"
  ADD COLUMN "siteDailyLimit" INTEGER NOT NULL DEFAULT 0;

-- Support fast site-wide daily reservation aggregation by dateKey + unreleased status
CREATE INDEX "VideoQuotaReservation_dateKey_releasedAt_idx"
  ON "VideoQuotaReservation"("dateKey", "releasedAt");
