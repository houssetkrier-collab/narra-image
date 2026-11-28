ALTER TABLE "GenerationJob"
    ADD COLUMN "localOutputCount" INTEGER CHECK ("localOutputCount" BETWEEN 0 AND 4),
    ADD COLUMN "localDeliveryHash" TEXT,
    ADD COLUMN "localDeliveryExpiresAt" TIMESTAMP(3);

CREATE OR REPLACE FUNCTION narra_settle_image_quota() RETURNS trigger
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
            IF NEW."localOutputCount" IS NOT NULL THEN
                delivered := NEW."localOutputCount";
            ELSE
                SELECT COUNT(*)::integer INTO delivered FROM "GenerationImage" WHERE "jobId" = NEW.id;
            END IF;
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

