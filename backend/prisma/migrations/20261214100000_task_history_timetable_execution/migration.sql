BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

ALTER TABLE "tasks"
  ADD COLUMN "archived_at" TIMESTAMPTZ(3),
  ADD COLUMN "recovery_of_task_id" UUID,
  ADD CONSTRAINT "tasks_recovery_not_self_check"
    CHECK ("recovery_of_task_id" IS NULL OR "recovery_of_task_id" <> "id");

CREATE UNIQUE INDEX "tasks_account_id_id_key"
  ON "tasks"("account_id", "id");
CREATE INDEX "tasks_account_id_archived_at_status_idx"
  ON "tasks"("account_id", "archived_at", "status");
CREATE INDEX "tasks_account_id_recovery_of_task_id_idx"
  ON "tasks"("account_id", "recovery_of_task_id");

ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_recovery_same_account_fkey"
    FOREIGN KEY ("account_id", "recovery_of_task_id")
    REFERENCES "tasks"("account_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "task_outcome_history" (
  "id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "status" "TaskStatus" NOT NULL,
  "title_snapshot" VARCHAR(240) NOT NULL,
  "scheduled_date" DATE,
  "deadline_snapshot" TIMESTAMPTZ(3),
  "outcome_at" TIMESTAMPTZ(3),
  "completed_at" TIMESTAMPTZ(3),
  "notes" TEXT,
  "corrects_outcome_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_outcome_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_outcome_history_task_fkey"
    FOREIGN KEY ("task_id") REFERENCES "tasks"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_outcome_history_task_id_id_key" UNIQUE ("task_id", "id"),
  CONSTRAINT "task_outcome_history_correction_not_self_check"
    CHECK ("corrects_outcome_id" IS NULL OR "corrects_outcome_id" <> "id"),
  CONSTRAINT "task_outcome_history_correction_same_task_fkey"
    FOREIGN KEY ("task_id", "corrects_outcome_id")
    REFERENCES "task_outcome_history"("task_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "task_outcome_history_corrects_outcome_id_key"
  ON "task_outcome_history"("corrects_outcome_id");
CREATE UNIQUE INDEX "task_outcome_history_task_id_corrects_outcome_id_key"
  ON "task_outcome_history"("task_id", "corrects_outcome_id");
CREATE INDEX "task_outcome_history_task_id_created_at_idx"
  ON "task_outcome_history"("task_id", "created_at");

ALTER TABLE "routine_occurrences"
  ADD COLUMN "title_snapshot" VARCHAR(200),
  ADD COLUMN "actual_start_at" TIMESTAMPTZ(3),
  ADD COLUMN "actual_end_at" TIMESTAMPTZ(3),
  ADD COLUMN "outcome_recorded_at" TIMESTAMPTZ(3),
  ADD COLUMN "notes" TEXT,
  ADD COLUMN "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD CONSTRAINT "routine_occurrences_actual_time_order_check"
    CHECK ("actual_start_at" IS NULL OR "actual_end_at" IS NULL OR "actual_end_at" > "actual_start_at");

CREATE UNIQUE INDEX "routine_occurrences_routine_version_id_scheduled_date_start_time_key"
  ON "routine_occurrences"("routine_version_id", "scheduled_date", "start_time");

REVOKE UPDATE, DELETE ON TABLE "task_outcome_history" FROM sathsec_zen_app;
GRANT SELECT, INSERT ON TABLE "task_outcome_history" TO sathsec_zen_app;
REVOKE DELETE ON TABLE "routine_occurrences" FROM sathsec_zen_app;

COMMIT;
