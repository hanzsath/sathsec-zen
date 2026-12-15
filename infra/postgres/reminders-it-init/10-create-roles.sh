#!/bin/sh
set -eu

bootstrap_password="$(cat /run/secrets/reminders_it_bootstrap_password)"
migrator_password="$(cat /run/secrets/reminders_it_migrator_password)"
runtime_password="$(cat /run/secrets/reminders_it_runtime_password)"
app_password="$(cat /run/secrets/reminders_it_app_password)"
export ZEN_REMINDERS_IT_BOOTSTRAP_PASSWORD="$bootstrap_password"
export ZEN_REMINDERS_IT_MIGRATOR_PASSWORD="$migrator_password"
export ZEN_REMINDERS_IT_RUNTIME_PASSWORD="$runtime_password"
export ZEN_REMINDERS_IT_APP_PASSWORD="$app_password"

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<'SQL'
\getenv bootstrap_password ZEN_REMINDERS_IT_BOOTSTRAP_PASSWORD
\getenv migrator_password ZEN_REMINDERS_IT_MIGRATOR_PASSWORD
\getenv runtime_password ZEN_REMINDERS_IT_RUNTIME_PASSWORD
\getenv app_password ZEN_REMINDERS_IT_APP_PASSWORD
SELECT format('CREATE ROLE sathsec_zen_reminders_it_bootstrap LOGIN PASSWORD %L', :'bootstrap_password') \gexec
SELECT format('CREATE ROLE sathsec_zen_reminders_it_migrator LOGIN PASSWORD %L', :'migrator_password') \gexec
SELECT format('CREATE ROLE sathsec_zen_reminders_it_runtime LOGIN PASSWORD %L', :'runtime_password') \gexec
SELECT format('CREATE ROLE sathsec_zen_app LOGIN PASSWORD %L', :'app_password') \gexec
GRANT sathsec_zen_app TO sathsec_zen_reminders_it_runtime;
GRANT CONNECT ON DATABASE sathsec_zen_reminders_it TO sathsec_zen_reminders_it_bootstrap, sathsec_zen_reminders_it_migrator, sathsec_zen_reminders_it_runtime, sathsec_zen_app;
REVOKE ALL ON DATABASE sathsec_zen_reminders_it FROM PUBLIC;
COMMENT ON DATABASE sathsec_zen_reminders_it IS 'sathsec-zen-reminders-integration-only';
\connect sathsec_zen_reminders_it
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO sathsec_zen_reminders_it_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO sathsec_zen_reminders_it_migrator;
GRANT USAGE ON SCHEMA public TO sathsec_zen_app, sathsec_zen_reminders_it_bootstrap;
ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_reminders_it_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sathsec_zen_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_reminders_it_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO sathsec_zen_app;
SQL

unset ZEN_REMINDERS_IT_BOOTSTRAP_PASSWORD ZEN_REMINDERS_IT_MIGRATOR_PASSWORD ZEN_REMINDERS_IT_RUNTIME_PASSWORD ZEN_REMINDERS_IT_APP_PASSWORD
