#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_verify_db_attachment
zen_require_db_healthy
zen_verify_api_config
before="$(zen_db_snapshot)"
if zen_systemd_service_managed "$ZEN_API_UNIT"; then
  zen_api_recovery_allow
  systemctl --user restart "$ZEN_API_UNIT"
else
  podman restart --time 10 "$ZEN_API" >/dev/null
fi
zen_wait_api
after="$(zen_db_snapshot)"
[[ "$before" == "$after" ]] || { echo 'Unexpected PostgreSQL/network/volume identity change during API restart.' >&2; exit 1; }
echo 'API restarted and passed health checks; PostgreSQL container and volume identities are unchanged.'
