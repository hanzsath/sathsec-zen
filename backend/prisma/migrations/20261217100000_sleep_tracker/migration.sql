BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TYPE "SleepEntryType" AS ENUM ('MAIN', 'NAP');

ALTER TABLE "sleep_entries"
  ADD COLUMN "type" "SleepEntryType" NOT NULL DEFAULT 'MAIN',
  ADD COLUMN "awake_minutes" INTEGER,
  ADD CONSTRAINT "sleep_entries_awake_minutes_nonnegative_check"
    CHECK ("awake_minutes" IS NULL OR "awake_minutes" >= 0);

COMMIT;
