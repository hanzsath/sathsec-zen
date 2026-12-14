#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_require_container "$ZEN_API"
zen_api_maintenance_enable
if zen_systemd_service_managed "$ZEN_API_UNIT"; then
  zen_api_recovery_inhibit
  systemctl --user stop "$ZEN_API_UNIT"
fi
state="$(podman inspect --format '{{.State.Status}}' "$ZEN_API")"
if [[ "$state" == running ]]; then podman stop --time 10 "$ZEN_API" >/dev/null; fi
echo 'Only sathsec-zen-api was stopped. PostgreSQL and its volume were not targeted.'
