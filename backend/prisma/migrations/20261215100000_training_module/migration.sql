BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TYPE "TrainingType" AS ENUM ('CALISTHENICS', 'YOGA');
CREATE TYPE "TrainingTrackingMode" AS ENUM ('REPETITIONS', 'DURATION');
CREATE TYPE "TrainingSessionStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'PARTIAL', 'MISSED', 'SKIPPED', 'CANCELLED');
CREATE TYPE "TrainingSetOutcome" AS ENUM ('COMPLETED', 'PARTIAL', 'FAILED', 'SKIPPED');
CREATE TYPE "TrainingSide" AS ENUM ('LEFT', 'RIGHT', 'BOTH');

CREATE TABLE "training_exercises" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "type" "TrainingType" NOT NULL,
  "tracking_mode" "TrainingTrackingMode" NOT NULL,
  "primary_muscles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "secondary_muscles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "difficulty" VARCHAR(40),
  "variation" VARCHAR(160),
  "instructions" TEXT,
  "technique_notes" TEXT,
  "personal_notes" TEXT,
  "reference_url" VARCHAR(2048),
  "archived_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "training_exercises_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "training_exercises_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "training_exercises_account_id_id_key" UNIQUE ("account_id", "id"),
  CONSTRAINT "training_exercises_name_not_blank_check" CHECK (length(trim("name")) > 0),
  CONSTRAINT "training_exercises_reference_https_check" CHECK ("reference_url" IS NULL OR "reference_url" ~ '^https://[^[:space:]]+$')
);
CREATE INDEX "training_exercises_account_id_type_archived_at_name_idx" ON "training_exercises"("account_id", "type", "archived_at", "name");

CREATE TABLE "training_plans" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "type" "TrainingType" NOT NULL,
  "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "notes" TEXT,
  "archived_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "training_plans_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "training_plans_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "training_plans_account_id_id_key" UNIQUE ("account_id", "id"),
  CONSTRAINT "training_plans_name_not_blank_check" CHECK (length(trim("name")) > 0),
  CONSTRAINT "training_plans_weekdays_check" CHECK ("weekdays" <@ ARRAY[1,2,3,4,5,6,7]::INTEGER[])
);
CREATE INDEX "training_plans_account_id_type_archived_at_name_idx" ON "training_plans"("account_id", "type", "archived_at", "name");

CREATE TABLE "training_plan_exercises" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "exercise_id" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "name_snapshot" VARCHAR(160) NOT NULL,
  "type_snapshot" "TrainingType" NOT NULL,
  "tracking_mode" "TrainingTrackingMode" NOT NULL,
  "notes" TEXT,
  CONSTRAINT "training_plan_exercises_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "training_plan_exercises_plan_fkey" FOREIGN KEY ("account_id", "plan_id") REFERENCES "training_plans"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_plan_exercises_exercise_fkey" FOREIGN KEY ("account_id", "exercise_id") REFERENCES "training_exercises"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_plan_exercises_plan_id_position_key" UNIQUE ("plan_id", "position"),
  CONSTRAINT "training_plan_exercises_id_account_id_key" UNIQUE ("id", "account_id"),
  CONSTRAINT "training_plan_exercises_position_positive_check" CHECK ("position" > 0),
  CONSTRAINT "training_plan_exercises_name_snapshot_not_blank_check" CHECK (length(trim("name_snapshot")) > 0)
);
CREATE INDEX "training_plan_exercises_account_id_exercise_id_idx" ON "training_plan_exercises"("account_id", "exercise_id");
CREATE INDEX "training_plan_exercises_account_id_plan_id_idx" ON "training_plan_exercises"("account_id", "plan_id");

CREATE TABLE "training_plan_sets" (
  "id" UUID NOT NULL,
  "plan_exercise_id" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "side" "TrainingSide",
  "target_repetitions" INTEGER,
  "target_hold_seconds" INTEGER,
  "planned_rest_seconds" INTEGER,
  CONSTRAINT "training_plan_sets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "training_plan_sets_plan_exercise_id_fkey" FOREIGN KEY ("plan_exercise_id") REFERENCES "training_plan_exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_plan_sets_plan_exercise_id_position_key" UNIQUE ("plan_exercise_id", "position"),
  CONSTRAINT "training_plan_sets_position_positive_check" CHECK ("position" > 0),
  CONSTRAINT "training_plan_sets_repetitions_check" CHECK ("target_repetitions" IS NULL OR "target_repetitions" BETWEEN 0 AND 10000),
  CONSTRAINT "training_plan_sets_hold_check" CHECK ("target_hold_seconds" IS NULL OR "target_hold_seconds" BETWEEN 1 AND 86400),
  CONSTRAINT "training_plan_sets_rest_check" CHECK ("planned_rest_seconds" IS NULL OR "planned_rest_seconds" BETWEEN 0 AND 3600),
  CONSTRAINT "training_plan_sets_target_check" CHECK ("target_repetitions" IS NOT NULL OR "target_hold_seconds" IS NOT NULL)
);
CREATE INDEX "training_plan_sets_plan_exercise_id_idx" ON "training_plan_sets"("plan_exercise_id");

CREATE TABLE "training_sessions" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "request_key" UUID,
  "plan_id" UUID,
  "plan_name_snapshot" VARCHAR(160),
  "title" VARCHAR(160) NOT NULL,
  "type" "TrainingType" NOT NULL,
  "local_date" DATE NOT NULL,
  "status" "TrainingSessionStatus" NOT NULL DEFAULT 'PLANNED',
  "started_at" TIMESTAMPTZ(3),
  "finished_at" TIMESTAMPTZ(3),
  "notes" TEXT,
  "archived_at" TIMESTAMPTZ(3),
  "recovery_of_session_id" UUID,
  "corrects_session_id" UUID,
  "correction_reason" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "training_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "training_sessions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "training_sessions_account_id_id_key" UNIQUE ("account_id", "id"),
  CONSTRAINT "training_sessions_account_id_request_key_key" UNIQUE ("account_id", "request_key"),
  CONSTRAINT "training_sessions_account_id_corrects_session_id_key" UNIQUE ("account_id", "corrects_session_id"),
  CONSTRAINT "training_sessions_plan_fkey" FOREIGN KEY ("account_id", "plan_id") REFERENCES "training_plans"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_sessions_recovery_fkey" FOREIGN KEY ("account_id", "recovery_of_session_id") REFERENCES "training_sessions"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_sessions_correction_fkey" FOREIGN KEY ("account_id", "corrects_session_id") REFERENCES "training_sessions"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_sessions_title_not_blank_check" CHECK (length(trim("title")) > 0),
  CONSTRAINT "training_sessions_not_self_link_check" CHECK (("recovery_of_session_id" IS NULL OR "recovery_of_session_id" <> "id") AND ("corrects_session_id" IS NULL OR "corrects_session_id" <> "id")),
  CONSTRAINT "training_sessions_exclusive_links_check" CHECK ("recovery_of_session_id" IS NULL OR "corrects_session_id" IS NULL),
  CONSTRAINT "training_sessions_time_order_check" CHECK ("started_at" IS NULL OR "finished_at" IS NULL OR "finished_at" > "started_at"),
  CONSTRAINT "training_sessions_correction_reason_check" CHECK ("corrects_session_id" IS NULL OR length(trim("correction_reason")) > 0)
);
CREATE INDEX "training_sessions_account_id_local_date_status_idx" ON "training_sessions"("account_id", "local_date", "status");
CREATE INDEX "training_sessions_account_id_type_local_date_idx" ON "training_sessions"("account_id", "type", "local_date");
CREATE INDEX "training_sessions_account_id_plan_id_idx" ON "training_sessions"("account_id", "plan_id");
CREATE INDEX "training_sessions_account_id_recovery_of_session_id_idx" ON "training_sessions"("account_id", "recovery_of_session_id");

CREATE TABLE "training_session_exercises" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "exercise_id" UUID,
  "position" INTEGER NOT NULL,
  "exercise_name" VARCHAR(160) NOT NULL,
  "type" "TrainingType" NOT NULL,
  "tracking_mode" "TrainingTrackingMode" NOT NULL,
  "notes" TEXT,
  CONSTRAINT "training_session_exercises_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "training_session_exercises_session_fkey" FOREIGN KEY ("account_id", "session_id") REFERENCES "training_sessions"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_session_exercises_exercise_fkey" FOREIGN KEY ("account_id", "exercise_id") REFERENCES "training_exercises"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_session_exercises_session_id_position_key" UNIQUE ("session_id", "position"),
  CONSTRAINT "training_session_exercises_id_account_id_key" UNIQUE ("id", "account_id"),
  CONSTRAINT "training_session_exercises_position_positive_check" CHECK ("position" > 0),
  CONSTRAINT "training_session_exercises_name_not_blank_check" CHECK (length(trim("exercise_name")) > 0)
);
CREATE INDEX "training_session_exercises_account_id_exercise_id_idx" ON "training_session_exercises"("account_id", "exercise_id");
CREATE INDEX "training_session_exercises_account_id_session_id_idx" ON "training_session_exercises"("account_id", "session_id");
CREATE INDEX "training_session_exercises_session_id_idx" ON "training_session_exercises"("session_id");

CREATE TABLE "training_session_sets" (
  "id" UUID NOT NULL,
  "session_exercise_id" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "side" "TrainingSide",
  "planned_repetitions" INTEGER,
  "actual_repetitions" INTEGER,
  "failed_attempts" INTEGER,
  "planned_hold_seconds" INTEGER,
  "actual_hold_seconds" INTEGER,
  "planned_rest_seconds" INTEGER,
  "actual_rest_seconds" INTEGER,
  "outcome" "TrainingSetOutcome",
  "perceived_difficulty" INTEGER,
  "notes" TEXT,
  CONSTRAINT "training_session_sets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "training_session_sets_exercise_fkey" FOREIGN KEY ("session_exercise_id") REFERENCES "training_session_exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "training_session_sets_session_exercise_id_position_key" UNIQUE ("session_exercise_id", "position"),
  CONSTRAINT "training_session_sets_position_positive_check" CHECK ("position" > 0),
  CONSTRAINT "training_session_sets_repetition_bounds_check" CHECK (("planned_repetitions" IS NULL OR "planned_repetitions" BETWEEN 0 AND 10000) AND ("actual_repetitions" IS NULL OR "actual_repetitions" BETWEEN 0 AND 10000)),
  CONSTRAINT "training_session_sets_failed_attempt_bounds_check" CHECK ("failed_attempts" IS NULL OR "failed_attempts" BETWEEN 0 AND 1000),
  CONSTRAINT "training_session_sets_hold_bounds_check" CHECK (("planned_hold_seconds" IS NULL OR "planned_hold_seconds" BETWEEN 1 AND 86400) AND ("actual_hold_seconds" IS NULL OR "actual_hold_seconds" BETWEEN 0 AND 86400)),
  CONSTRAINT "training_session_sets_rest_bounds_check" CHECK (("planned_rest_seconds" IS NULL OR "planned_rest_seconds" BETWEEN 0 AND 3600) AND ("actual_rest_seconds" IS NULL OR "actual_rest_seconds" BETWEEN 0 AND 3600)),
  CONSTRAINT "training_session_sets_difficulty_check" CHECK ("perceived_difficulty" IS NULL OR "perceived_difficulty" BETWEEN 1 AND 10)
);
CREATE INDEX "training_session_sets_session_exercise_id_idx" ON "training_session_sets"("session_exercise_id");

CREATE FUNCTION "training_guard_finalized_session"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('PLANNED', 'IN_PROGRESS') THEN
      RAISE EXCEPTION 'training sessions must be assembled before finalization' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" NOT IN ('PLANNED', 'IN_PROGRESS') THEN
      RAISE EXCEPTION 'finalized training sessions are immutable' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" NOT IN ('PLANNED', 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'finalized training sessions are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "training_sessions_finalized_immutable"
  BEFORE INSERT OR UPDATE OR DELETE ON "training_sessions"
  FOR EACH ROW EXECUTE FUNCTION "training_guard_finalized_session"();

CREATE FUNCTION "training_guard_session_links"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_status "TrainingSessionStatus"; creates_cycle BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."recovery_of_session_id" IS NOT NULL AND NEW."recovery_of_session_id" IS DISTINCT FROM OLD."recovery_of_session_id" THEN
      RAISE EXCEPTION 'training recovery relationships are immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD."corrects_session_id" IS NOT NULL AND NEW."corrects_session_id" IS DISTINCT FROM OLD."corrects_session_id" THEN
      RAISE EXCEPTION 'training correction relationships are immutable' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF NEW."recovery_of_session_id" IS NULL AND NEW."corrects_session_id" IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM account_row."id"
  FROM "accounts" AS account_row
  WHERE account_row."id" = NEW."account_id"
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'training owner was not found' USING ERRCODE = '23503';
  END IF;

  IF NEW."recovery_of_session_id" IS NOT NULL THEN
    SELECT source."status" INTO target_status
    FROM "training_sessions" AS source
    WHERE source."id" = NEW."recovery_of_session_id" AND source."account_id" = NEW."account_id";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'training recovery source was not found for this owner' USING ERRCODE = '23503';
    END IF;
    IF target_status <> 'MISSED' OR EXISTS (
      SELECT 1 FROM "training_sessions" AS successor
      WHERE successor."corrects_session_id" = NEW."recovery_of_session_id"
        AND successor."account_id" = NEW."account_id"
    ) THEN
      RAISE EXCEPTION 'training recovery source must be the current missed session revision' USING ERRCODE = '23514';
    END IF;
    WITH RECURSIVE recovery_chain("id", "parent_id") AS (
      SELECT source."id", source."recovery_of_session_id"
      FROM "training_sessions" AS source
      WHERE source."id" = NEW."recovery_of_session_id" AND source."account_id" = NEW."account_id"
      UNION
      SELECT parent."id", parent."recovery_of_session_id"
      FROM "training_sessions" AS parent
      JOIN recovery_chain AS chain ON parent."id" = chain."parent_id"
      WHERE parent."account_id" = NEW."account_id"
    )
    SELECT EXISTS (SELECT 1 FROM recovery_chain WHERE "id" = NEW."id") INTO creates_cycle;
    IF creates_cycle THEN
      RAISE EXCEPTION 'training recovery relationship would create a cycle' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."corrects_session_id" IS NOT NULL THEN
    SELECT source."status" INTO target_status
    FROM "training_sessions" AS source
    WHERE source."id" = NEW."corrects_session_id" AND source."account_id" = NEW."account_id";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'training correction source was not found for this owner' USING ERRCODE = '23503';
    END IF;
    IF target_status NOT IN ('COMPLETED', 'PARTIAL', 'MISSED', 'SKIPPED', 'CANCELLED') THEN
      RAISE EXCEPTION 'training correction source must be finalized' USING ERRCODE = '23514';
    END IF;
    WITH RECURSIVE correction_chain("id", "parent_id") AS (
      SELECT source."id", source."corrects_session_id"
      FROM "training_sessions" AS source
      WHERE source."id" = NEW."corrects_session_id" AND source."account_id" = NEW."account_id"
      UNION
      SELECT parent."id", parent."corrects_session_id"
      FROM "training_sessions" AS parent
      JOIN correction_chain AS chain ON parent."id" = chain."parent_id"
      WHERE parent."account_id" = NEW."account_id"
    )
    SELECT EXISTS (SELECT 1 FROM correction_chain WHERE "id" = NEW."id") INTO creates_cycle;
    IF creates_cycle THEN
      RAISE EXCEPTION 'training correction relationship would create a cycle' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "training_sessions_links_guard"
  BEFORE INSERT OR UPDATE OF "account_id", "recovery_of_session_id", "corrects_session_id" ON "training_sessions"
  FOR EACH ROW EXECUTE FUNCTION "training_guard_session_links"();

CREATE FUNCTION "training_assert_editable_sessions"(affected_session_ids UUID[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE target_session_id UUID; target_status "TrainingSessionStatus";
BEGIN
  FOR target_session_id IN
    SELECT DISTINCT candidate."session_id"
    FROM unnest(affected_session_ids) AS candidate("session_id")
    WHERE candidate."session_id" IS NOT NULL
    ORDER BY candidate."session_id"
  LOOP
    SELECT session_row."status" INTO target_status
    FROM "training_sessions" AS session_row
    WHERE session_row."id" = target_session_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'training session parent was not found' USING ERRCODE = '23503';
    END IF;
    IF target_status NOT IN ('PLANNED', 'IN_PROGRESS') THEN
      RAISE EXCEPTION 'finalized training session children are immutable' USING ERRCODE = '55000';
    END IF;
  END LOOP;
END;
$$;

CREATE FUNCTION "training_guard_finalized_session_child"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_session_exercise_ids UUID[]; affected_session_ids UUID[] := ARRAY[]::UUID[]; exercise_row RECORD;
BEGIN
  IF TG_OP = 'INSERT' THEN
    target_session_exercise_ids := ARRAY[NEW."session_exercise_id"];
  ELSIF TG_OP = 'DELETE' THEN
    target_session_exercise_ids := ARRAY[OLD."session_exercise_id"];
  ELSE
    target_session_exercise_ids := ARRAY[OLD."session_exercise_id", NEW."session_exercise_id"];
  END IF;

  FOR exercise_row IN
    SELECT parent_exercise."id", parent_exercise."session_id"
    FROM "training_session_exercises" AS parent_exercise
    WHERE parent_exercise."id" = ANY(target_session_exercise_ids)
    ORDER BY parent_exercise."id"
    FOR UPDATE
  LOOP
    affected_session_ids := array_append(affected_session_ids, exercise_row."session_id");
  END LOOP;

  PERFORM "training_assert_editable_sessions"(affected_session_ids);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "training_session_sets_finalized_immutable"
  BEFORE INSERT OR UPDATE OR DELETE ON "training_session_sets"
  FOR EACH ROW EXECUTE FUNCTION "training_guard_finalized_session_child"();

CREATE FUNCTION "training_guard_finalized_exercise"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected_session_ids UUID[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    affected_session_ids := ARRAY[NEW."session_id"];
  ELSIF TG_OP = 'DELETE' THEN
    affected_session_ids := ARRAY[OLD."session_id"];
  ELSE
    affected_session_ids := ARRAY[OLD."session_id", NEW."session_id"];
  END IF;
  PERFORM "training_assert_editable_sessions"(affected_session_ids);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "training_session_exercises_finalized_immutable"
  BEFORE INSERT OR UPDATE OR DELETE ON "training_session_exercises"
  FOR EACH ROW EXECUTE FUNCTION "training_guard_finalized_exercise"();

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "training_exercises", "training_plans", "training_plan_exercises", "training_plan_sets", "training_sessions", "training_session_exercises", "training_session_sets" TO sathsec_zen_app;
REVOKE DELETE ON TABLE "training_exercises", "training_plans", "training_sessions" FROM sathsec_zen_app;
REVOKE ALL ON FUNCTION "training_assert_editable_sessions"(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION "training_guard_finalized_session"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "training_guard_finalized_session_child"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "training_guard_finalized_exercise"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "training_guard_session_links"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "training_assert_editable_sessions"(UUID[]), "training_guard_finalized_session"(), "training_guard_finalized_session_child"(), "training_guard_finalized_exercise"(), "training_guard_session_links"() TO sathsec_zen_app;

COMMIT;
