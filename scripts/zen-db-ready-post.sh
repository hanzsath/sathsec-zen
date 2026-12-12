#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_verify_db_attachment

timeout="${ZEN_SYSTEMD_DB_READY_TIMEOUT_SECONDS:-90}"
[[ "$timeout" =~ ^[0-9]+$ ]] && ((timeout >= 1 && timeout <= 300)) || {
  echo 'Database readiness timeout must be between 1 and 300 seconds.' >&2
  exit 64
}
deadline=$((SECONDS + timeout))
until zen_require_db_healthy >/dev/null 2>&1; do
  if ((SECONDS >= deadline)); then
    echo "PostgreSQL did not become healthy within ${timeout}s; API recovery was not requested." >&2
    exit 1
  fi
  sleep 1
done

if zen_api_recovery_inhibited; then
  echo 'PostgreSQL is healthy; API recovery is intentionally inhibited.'
  exit 0
fi

if ! zen_systemd_service_managed "$ZEN_API_UNIT"; then
  echo 'PostgreSQL is healthy; the API unit is not enabled or active, so no automatic API start was requested.'
  exit 0
fi

# Queue without waiting: the API unit is ordered After the DB unit, whose
# startup includes this post-command. Its ExecCondition and bounded DB
# readiness check close the race between this request and deliberate deploys.
if ! systemctl --user start --no-block "$ZEN_API_UNIT"; then
  echo 'PostgreSQL is healthy, but systemd rejected the API recovery request; the DB unit remains healthy for separate API diagnosis.' >&2
  exit 0
fi
echo 'PostgreSQL is healthy; queued API recovery through the existing user unit.'
