-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'COMPLETED', 'MISSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RoutineExceptionKind" AS ENUM ('SKIP', 'RESCHEDULE');

-- CreateEnum
CREATE TYPE "RoutineOccurrenceStatus" AS ENUM ('PENDING', 'COMPLETED', 'MISSED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "SleepQuality" AS ENUM ('POOR', 'FAIR', 'GOOD', 'GREAT');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('UPCOMING_ACTIVITY', 'TASK_DEADLINE', 'OVERDUE_TASK', 'WATER_REMINDER', 'BEDTIME_REMINDER', 'DAILY_SUMMARY');

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "singleton_key" INTEGER NOT NULL DEFAULT 1,
    "username" VARCHAR(80) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "user_agent" VARCHAR(500),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "timezone" VARCHAR(80) NOT NULL DEFAULT 'Asia/Colombo',
    "date_format" VARCHAR(32) NOT NULL DEFAULT 'YYYY-MM-DD',
    "time_format" VARCHAR(8) NOT NULL DEFAULT '24h',
    "week_starts_on" SMALLINT NOT NULL DEFAULT 1,
    "accent_color" CHAR(7) NOT NULL DEFAULT '#A78BFA',
    "sidebar_collapsed" BOOLEAN NOT NULL DEFAULT false,
    "reduced_motion" BOOLEAN NOT NULL DEFAULT false,
    "default_water_goal_ml" INTEGER NOT NULL DEFAULT 2000,
    "water_quick_add_ml" INTEGER[] DEFAULT ARRAY[150, 250, 500]::INTEGER[],
    "default_sleep_goal_minutes" INTEGER NOT NULL DEFAULT 480,
    "preferred_bedtime" TIME(0),
    "preferred_wake_time" TIME(0),
    "timetable_reminder_minutes" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "color" CHAR(7),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "category_id" UUID,
    "title" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "scheduled_date" DATE,
    "deadline" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "routines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "routines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "routine_versions" (
    "id" UUID NOT NULL,
    "routine_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "effective_start" DATE NOT NULL,
    "effective_end" DATE,
    "weekdays" INTEGER[],
    "start_time" TIME(0) NOT NULL,
    "end_time" TIME(0) NOT NULL,
    "description" TEXT,
    "category_id" UUID,
    "color" CHAR(7) NOT NULL DEFAULT '#A78BFA',
    "reminder_minutes" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "routine_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "routine_exceptions" (
    "id" UUID NOT NULL,
    "routine_version_id" UUID NOT NULL,
    "occurrence_date" DATE NOT NULL,
    "kind" "RoutineExceptionKind" NOT NULL,
    "replacement_date" DATE,
    "replacement_start_time" TIME(0),
    "replacement_end_time" TIME(0),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "routine_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "routine_occurrences" (
    "id" UUID NOT NULL,
    "routine_version_id" UUID NOT NULL,
    "occurrence_date" DATE NOT NULL,
    "scheduled_date" DATE NOT NULL,
    "start_time" TIME(0) NOT NULL,
    "end_time" TIME(0) NOT NULL,
    "status" "RoutineOccurrenceStatus" NOT NULL DEFAULT 'PENDING',
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "routine_occurrences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "water_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "amount_ml" INTEGER NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "water_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "water_goal_history" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "effective_date" DATE NOT NULL,
    "goal_ml" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "water_goal_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sleep_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "bedtime" TIMESTAMPTZ(3) NOT NULL,
    "wake_time" TIMESTAMPTZ(3) NOT NULL,
    "quality" "SleepQuality",
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sleep_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sleep_goal_history" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "effective_date" DATE NOT NULL,
    "goal_minutes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sleep_goal_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "dedupe_key" VARCHAR(240) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),
    "dismissed_at" TIMESTAMPTZ(3),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "interval_minutes" INTEGER,
    "quiet_start" TIME(0),
    "quiet_end" TIME(0),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" UUID NOT NULL,
    "account_id" UUID,
    "event_type" VARCHAR(80) NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_singleton_key_key" ON "accounts"("singleton_key");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_username_key" ON "accounts"("username");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_account_id_expires_at_revoked_at_idx" ON "sessions"("account_id", "expires_at", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "app_settings_account_id_key" ON "app_settings"("account_id");

-- CreateIndex
CREATE INDEX "categories_account_id_active_sort_order_idx" ON "categories"("account_id", "active", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "categories_account_id_name_key" ON "categories"("account_id", "name");

-- CreateIndex
CREATE INDEX "tasks_account_id_status_deadline_idx" ON "tasks"("account_id", "status", "deadline");

-- CreateIndex
CREATE INDEX "tasks_account_id_scheduled_date_idx" ON "tasks"("account_id", "scheduled_date");

-- CreateIndex
CREATE INDEX "tasks_category_id_idx" ON "tasks"("category_id");

-- CreateIndex
CREATE INDEX "routines_account_id_active_idx" ON "routines"("account_id", "active");

-- CreateIndex
CREATE INDEX "routine_versions_routine_id_effective_start_effective_end_idx" ON "routine_versions"("routine_id", "effective_start", "effective_end");

-- CreateIndex
CREATE UNIQUE INDEX "routine_versions_routine_id_version_key" ON "routine_versions"("routine_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "routine_exceptions_routine_version_id_occurrence_date_key" ON "routine_exceptions"("routine_version_id", "occurrence_date");

-- CreateIndex
CREATE INDEX "routine_occurrences_scheduled_date_start_time_idx" ON "routine_occurrences"("scheduled_date", "start_time");

-- CreateIndex
CREATE UNIQUE INDEX "routine_occurrences_routine_version_id_occurrence_date_key" ON "routine_occurrences"("routine_version_id", "occurrence_date");

-- CreateIndex
CREATE INDEX "water_entries_account_id_occurred_at_idx" ON "water_entries"("account_id", "occurred_at");

-- CreateIndex
CREATE INDEX "water_goal_history_account_id_effective_date_idx" ON "water_goal_history"("account_id", "effective_date");

-- CreateIndex
CREATE UNIQUE INDEX "water_goal_history_account_id_effective_date_key" ON "water_goal_history"("account_id", "effective_date");

-- CreateIndex
CREATE INDEX "sleep_entries_account_id_wake_time_idx" ON "sleep_entries"("account_id", "wake_time");

-- CreateIndex
CREATE INDEX "sleep_goal_history_account_id_effective_date_idx" ON "sleep_goal_history"("account_id", "effective_date");

-- CreateIndex
CREATE UNIQUE INDEX "sleep_goal_history_account_id_effective_date_key" ON "sleep_goal_history"("account_id", "effective_date");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "notifications_account_id_created_at_idx" ON "notifications"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_account_id_read_at_dismissed_at_idx" ON "notifications"("account_id", "read_at", "dismissed_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_account_id_type_key" ON "notification_preferences"("account_id", "type");

-- CreateIndex
CREATE INDEX "security_events_occurred_at_idx" ON "security_events"("occurred_at");

-- CreateIndex
CREATE INDEX "security_events_account_id_occurred_at_idx" ON "security_events"("account_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routines" ADD CONSTRAINT "routines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_versions" ADD CONSTRAINT "routine_versions_routine_id_fkey" FOREIGN KEY ("routine_id") REFERENCES "routines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_versions" ADD CONSTRAINT "routine_versions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_exceptions" ADD CONSTRAINT "routine_exceptions_routine_version_id_fkey" FOREIGN KEY ("routine_version_id") REFERENCES "routine_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_occurrences" ADD CONSTRAINT "routine_occurrences_routine_version_id_fkey" FOREIGN KEY ("routine_version_id") REFERENCES "routine_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "water_entries" ADD CONSTRAINT "water_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "water_goal_history" ADD CONSTRAINT "water_goal_history_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sleep_entries" ADD CONSTRAINT "sleep_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sleep_goal_history" ADD CONSTRAINT "sleep_goal_history_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Database constraints that Prisma schema syntax cannot currently express.
ALTER TABLE "app_settings" ALTER COLUMN "water_quick_add_ml" SET NOT NULL;
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_single_owner_check" CHECK ("singleton_key" = 1);
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_valid_preferences_check"
  CHECK ("week_starts_on" BETWEEN 0 AND 6
    AND "default_water_goal_ml" > 0
    AND "default_sleep_goal_minutes" > 0
    AND "time_format" IN ('12h', '24h')
    AND cardinality("water_quick_add_ml") > 0
    AND array_position("water_quick_add_ml", NULL) IS NULL
    AND 0 < ALL ("water_quick_add_ml")
    AND ("timetable_reminder_minutes" IS NULL OR "timetable_reminder_minutes" > 0));
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_title_not_blank_check" CHECK (length(trim("title")) > 0);
ALTER TABLE "routine_versions" ADD CONSTRAINT "routine_versions_valid_schedule_check"
  CHECK (cardinality("weekdays") > 0
    AND "weekdays" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]
    AND "end_time" > "start_time"
    AND ("effective_end" IS NULL OR "effective_end" >= "effective_start")
    AND ("reminder_minutes" IS NULL OR "reminder_minutes" > 0));
ALTER TABLE "routine_exceptions" ADD CONSTRAINT "routine_exceptions_reschedule_fields_check"
  CHECK (("kind" = 'SKIP' AND "replacement_date" IS NULL AND "replacement_start_time" IS NULL AND "replacement_end_time" IS NULL)
    OR ("kind" = 'RESCHEDULE' AND "replacement_date" IS NOT NULL
      AND "replacement_start_time" IS NOT NULL AND "replacement_end_time" > "replacement_start_time"));
ALTER TABLE "water_entries" ADD CONSTRAINT "water_entries_amount_positive_check" CHECK ("amount_ml" > 0);
ALTER TABLE "water_goal_history" ADD CONSTRAINT "water_goal_history_positive_check" CHECK ("goal_ml" > 0);
ALTER TABLE "sleep_entries" ADD CONSTRAINT "sleep_entries_wake_after_bedtime_check" CHECK ("wake_time" > "bedtime");
ALTER TABLE "sleep_goal_history" ADD CONSTRAINT "sleep_goal_history_positive_check" CHECK ("goal_minutes" > 0);
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_valid_check"
  CHECK (("interval_minutes" IS NULL OR "interval_minutes" > 0)
    AND (("quiet_start" IS NULL AND "quiet_end" IS NULL)
      OR ("quiet_start" IS NOT NULL AND "quiet_end" IS NOT NULL)));
