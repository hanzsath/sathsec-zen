#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_verify_db_attachment
before="$(zen_db_snapshot)"
state="$(podman inspect --format '{{.State.Status}}' "$ZEN_DB")"
if zen_systemd_service_managed "$ZEN_DB_UNIT"; then
  systemctl --user start "$ZEN_DB_UNIT"
elif [[ "$state" != running ]]; then
  podman start "$ZEN_DB" >/dev/null
fi
for attempt in $(seq 1 45); do
  health="$(podman inspect --format '{{.State.Health.Status}}' "$ZEN_DB" 2>/dev/null || true)"
  [[ "$health" == healthy ]] && break
  sleep 2
done
[[ "$(podman inspect --format '{{.State.Health.Status}}' "$ZEN_DB")" == healthy ]] || { echo 'PostgreSQL did not become healthy.' >&2; exit 1; }
after="$(zen_db_snapshot)"
[[ "$before" == "$after" ]] || { echo 'Database/container/network/volume identity changed unexpectedly.' >&2; exit 1; }
echo 'PostgreSQL is healthy; existing container and persistent volume identities are unchanged.'
