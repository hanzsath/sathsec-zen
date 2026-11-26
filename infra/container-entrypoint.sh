#!/bin/sh
set -eu

role="${ZEN_DB_ROLE:-app}"
db_name="${DATABASE_NAME:-sathsec_zen}"
case "$role" in
  app) db_user="sathsec_zen_app"; secret_file="/run/secrets/app_password" ;;
  migrator) db_user="sathsec_zen_migrator"; secret_file="/run/secrets/migrator_password" ;;
  *) echo 'Invalid database role configuration' >&2; exit 64 ;;
esac
if [ ! -r "$secret_file" ]; then
  echo 'Required database credential file is unavailable' >&2
  exit 78
fi
db_password="$(cat "$secret_file")"
if [ -z "$db_password" ]; then
  echo 'Database credential file is empty' >&2
  exit 78
fi
export DATABASE_URL="postgresql://${db_user}:${db_password}@sathsec-zen-db:5432/${db_name}?schema=public"
export DIRECT_URL="$DATABASE_URL"
unset db_password
exec "$@"
