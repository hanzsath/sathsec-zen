BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

ALTER TABLE "water_entries"
  ADD COLUMN "local_date" DATE;

ALTER TABLE "water_goal_history"
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "water_goal_history"
  ADD CONSTRAINT "water_goal_history_revision_positive_check"
  CHECK ("revision" > 0);

CREATE INDEX "water_entries_account_id_local_date_occurred_at_idx"
  ON "water_entries"("account_id", "local_date", "occurred_at");

COMMIT;
