#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  echo 'Usage: scripts/restore-verify.sh <archive.dump> <verification-database-name>' >&2
  exit 64
fi
archive="$1"
target_db="$2"
case "$target_db" in
  sathsec_zen_restore_verify_*)
    suffix="${target_db#sathsec_zen_restore_verify_}"
    case "$suffix" in ''|*[!a-zA-Z0-9_]*) echo 'Invalid verification database name.' >&2; exit 64 ;; esac
    ;;
  *) echo 'Target database must start with sathsec_zen_restore_verify_.' >&2; exit 64 ;;
esac
if [ "${#target_db}" -gt 63 ]; then
  echo "Target database name exceeds PostgreSQL's 63-character limit." >&2
  exit 64
fi
container="${ZEN_RESTORE_CONTAINER:-}"
if [ -z "$container" ]; then
  echo 'Set ZEN_RESTORE_CONTAINER to a separately isolated PostgreSQL verification container.' >&2
  exit 64
fi
if [ ! -s "$archive" ]; then
  echo 'Backup archive is missing or empty.' >&2
  exit 66
fi
role="$(podman inspect --format '{{ index .Config.Labels "com.sathsec-zen.role" }}' "$container" 2>/dev/null || true)"
if [ "$role" != restore-verification ]; then
  echo 'Refusing restore: target container lacks the restore-verification label.' >&2
  exit 77
fi
if [ "$container" = sathsec-zen-db ] || [ "$container" = sathsec-zen-api ]; then
  echo 'Refusing to use an application container as a restore target.' >&2
  exit 77
fi
check_query="SELECT 1 FROM pg_database WHERE datname = '$target_db'"
podman exec --env ZEN_TARGET_DB="$target_db" --env ZEN_CHECK_QUERY="$check_query" "$container" sh -eu -c '
  export PGPASSWORD="$(cat /run/secrets/restore_password)"
  exists="$(psql -U sathsec_zen_restore -d postgres -Atc "$ZEN_CHECK_QUERY")"
  if [ "$exists" = 1 ]; then echo "Target database already exists" >&2; exit 73; fi
  createdb -U sathsec_zen_restore "$ZEN_TARGET_DB"
'
restore_command='export PGPASSWORD="$(cat /run/secrets/restore_password)"; exec pg_restore --exit-on-error --no-owner --username=sathsec_zen_restore --dbname="$ZEN_TARGET_DB"'
podman exec -i --env ZEN_TARGET_DB="$target_db" "$container" sh -eu -c "$restore_command" < "$archive"
echo "Restore verification data loaded into $container:$target_db. Review it before cleanup."
