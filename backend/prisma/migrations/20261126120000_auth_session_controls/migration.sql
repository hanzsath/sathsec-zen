CREATE TYPE "LoginAttemptScope" AS ENUM ('ACCOUNT', 'IP');

ALTER TABLE "sessions"
  ADD COLUMN "csrf_token_hash" CHAR(64) NOT NULL,
  ADD COLUMN "absolute_expires_at" TIMESTAMPTZ(3) NOT NULL;
ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_expiry_order_check" CHECK ("created_at" <= "absolute_expires_at" AND "expires_at" <= "absolute_expires_at");

CREATE TABLE "login_attempts" (
  "id" UUID NOT NULL,
  "scope" "LoginAttemptScope" NOT NULL,
  "scope_key" CHAR(64) NOT NULL,
  "failure_count" INTEGER NOT NULL DEFAULT 0,
  "window_started_at" TIMESTAMPTZ(3) NOT NULL,
  "restricted_until" TIMESTAMPTZ(3),
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "login_attempts_failure_count_check" CHECK ("failure_count" >= 0)
);

CREATE UNIQUE INDEX "login_attempts_scope_key_key" ON "login_attempts"("scope_key");
CREATE INDEX "login_attempts_restricted_until_idx" ON "login_attempts"("restricted_until");
CREATE INDEX "login_attempts_updated_at_idx" ON "login_attempts"("updated_at");

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "login_attempts" TO sathsec_zen_app;
