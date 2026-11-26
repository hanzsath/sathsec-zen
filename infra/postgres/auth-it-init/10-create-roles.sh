#!/bin/sh
set -eu
ZEN_AUTH_IT_APP_PASSWORD="$(cat "$ZEN_AUTH_IT_APP_PASSWORD_FILE")"
ZEN_AUTH_IT_MIGRATOR_PASSWORD="$(cat "$ZEN_AUTH_IT_MIGRATOR_PASSWORD_FILE")"
export ZEN_AUTH_IT_APP_PASSWORD ZEN_AUTH_IT_MIGRATOR_PASSWORD
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<'SQL'
\getenv app_password ZEN_AUTH_IT_APP_PASSWORD
\getenv migrator_password ZEN_AUTH_IT_MIGRATOR_PASSWORD
SELECT format('CREATE ROLE sathsec_zen_auth_it_migrator LOGIN PASSWORD %L', :'migrator_password') \gexec
SELECT format('CREATE ROLE sathsec_zen_auth_it_app LOGIN PASSWORD %L', :'app_password') \gexec
CREATE ROLE sathsec_zen_app NOLOGIN;
GRANT sathsec_zen_app TO sathsec_zen_auth_it_app;
GRANT CONNECT ON DATABASE sathsec_zen_auth_it TO sathsec_zen_auth_it_migrator, sathsec_zen_auth_it_app;
REVOKE ALL ON DATABASE sathsec_zen_auth_it FROM PUBLIC;
COMMENT ON DATABASE sathsec_zen_auth_it IS 'sathsec-zen-auth-integration-only';
\connect sathsec_zen_auth_it
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO sathsec_zen_auth_it_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO sathsec_zen_auth_it_migrator;
GRANT USAGE ON SCHEMA public TO sathsec_zen_auth_it_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_auth_it_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sathsec_zen_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_auth_it_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO sathsec_zen_app;
SQL
unset ZEN_AUTH_IT_APP_PASSWORD ZEN_AUTH_IT_MIGRATOR_PASSWORD
