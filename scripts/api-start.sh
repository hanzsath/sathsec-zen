#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_verify_db_attachment
zen_require_db_healthy
zen_verify_api_config
state="$(podman inspect --format '{{.State.Status}}' "$ZEN_API")"
if zen_systemd_service_managed "$ZEN_API_UNIT"; then
  zen_api_recovery_allow
  systemctl --user start "$ZEN_API_UNIT"
elif [[ "$state" != running ]]; then
  podman start "$ZEN_API" >/dev/null
fi
zen_wait_api
zen_require_db_healthy
zen_verify_api_config
zen_api_maintenance_clear
echo 'API is healthy and ready on 127.0.0.1:4310; no dependency container was started or recreated.'
