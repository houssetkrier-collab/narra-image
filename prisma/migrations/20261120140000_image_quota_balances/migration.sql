ALTER TABLE "CheckInRecord" ADD COLUMN "rewardImages" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "ImageQuotaGrant" (
    "id" UUID NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "adminId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL CHECK ("amount" > 0),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ImageQuotaGrant_userId_idx" ON "ImageQuotaGrant"("userId");

CREATE TABLE "ImageQuotaReservation" (
    "jobId" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "dateKey" TEXT NOT NULL,
    "dailyCount" INTEGER NOT NULL CHECK ("dailyCount" BETWEEN 0 AND 50),
    "permanentCount" INTEGER NOT NULL CHECK ("permanentCount" >= 0),
    "expiresAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3)
);
CREATE INDEX "ImageQuotaReservation_userId_dateKey_idx" ON "ImageQuotaReservation"("userId", "dateKey");

-- Settle before the transaction publishes the job status. Successful Worker
-- transactions write the image records before changing the job status.
CREATE FUNCTION narra_settle_image_quota() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    allocation "ImageQuotaReservation"%ROWTYPE;
    delivered INTEGER := 0;
BEGIN
    IF TG_OP = 'DELETE' THEN
        DELETE FROM "ImageQuotaReservation"
        WHERE "jobId" = OLD.id AND "settledAt" IS NULL;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND (OLD.status IS NOT DISTINCT FROM NEW.status
        OR NEW.status NOT IN ('SUCCEEDED', 'FAILED')) THEN
        RETURN NEW;
    END IF;

    SELECT * INTO allocation FROM "ImageQuotaReservation"
    WHERE "jobId" = NEW.id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF allocation."userId" <> NEW."userId" OR (TG_OP = 'INSERT'
        AND allocation."expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')) THEN
        RAISE EXCEPTION 'image quota reservation unavailable';
    END IF;

    IF TG_OP = 'INSERT' THEN
        UPDATE "ImageQuotaReservation" SET "expiresAt" = NULL WHERE "jobId" = NEW.id;
    END IF;

    IF allocation."settledAt" IS NULL AND NEW.status IN ('SUCCEEDED', 'FAILED') THEN
        IF NEW.status = 'SUCCEEDED' THEN
            SELECT COUNT(*)::integer INTO delivered FROM "GenerationImage" WHERE "jobId" = NEW.id;
        END IF;
        UPDATE "ImageQuotaReservation"
        SET "dailyCount" = LEAST(allocation."dailyCount", delivered),
            "permanentCount" = LEAST(allocation."permanentCount", GREATEST(0, delivered - allocation."dailyCount")),
            "settledAt" = clock_timestamp() AT TIME ZONE 'UTC'
        WHERE "jobId" = NEW.id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER narra_image_quota_job_settlement
AFTER INSERT OR UPDATE OF status OR DELETE ON "GenerationJob"
FOR EACH ROW EXECUTE FUNCTION narra_settle_image_quota();
