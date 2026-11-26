#!/bin/sh
set -eu
app_password="$(cat /run/secrets/tasks_it_app_password)"
migrator_password="$(cat /run/secrets/tasks_it_migrator_password)"
export ZEN_TASKS_IT_APP_PASSWORD="$app_password"
export ZEN_TASKS_IT_MIGRATOR_PASSWORD="$migrator_password"
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<'SQL'
\getenv app_password ZEN_TASKS_IT_APP_PASSWORD
\getenv migrator_password ZEN_TASKS_IT_MIGRATOR_PASSWORD
SELECT format('CREATE ROLE sathsec_zen_tasks_it_migrator LOGIN PASSWORD %L', :'migrator_password') \gexec
SELECT format('CREATE ROLE sathsec_zen_tasks_it_app LOGIN PASSWORD %L', :'app_password') \gexec
CREATE ROLE sathsec_zen_app NOLOGIN;
GRANT sathsec_zen_app TO sathsec_zen_tasks_it_app;
GRANT CONNECT ON DATABASE sathsec_zen_tasks_it TO sathsec_zen_tasks_it_migrator, sathsec_zen_tasks_it_app;
REVOKE ALL ON DATABASE sathsec_zen_tasks_it FROM PUBLIC;
COMMENT ON DATABASE sathsec_zen_tasks_it IS 'sathsec-zen-tasks-integration-only';
\connect sathsec_zen_tasks_it
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO sathsec_zen_tasks_it_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO sathsec_zen_tasks_it_migrator;
GRANT USAGE ON SCHEMA public TO sathsec_zen_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_tasks_it_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sathsec_zen_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_tasks_it_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO sathsec_zen_app;
SQL
unset ZEN_TASKS_IT_APP_PASSWORD ZEN_TASKS_IT_MIGRATOR_PASSWORD
