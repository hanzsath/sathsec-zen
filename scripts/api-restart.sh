#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_verify_db_attachment
zen_require_db_healthy
zen_verify_api_config
before="$(zen_db_snapshot)"
podman restart --time 10 "$ZEN_API" >/dev/null
zen_wait_api
after="$(zen_db_snapshot)"
[[ "$before" == "$after" ]] || { echo 'Unexpected PostgreSQL/network/volume identity change during API restart.' >&2; exit 1; }
echo 'API restarted and passed health checks; PostgreSQL container and volume identities are unchanged.'
