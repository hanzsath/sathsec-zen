#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_require_container "$ZEN_API"
state="$(podman inspect --format '{{.State.Status}}' "$ZEN_API")"
if [[ "$state" == running ]]; then podman stop --time 10 "$ZEN_API" >/dev/null; fi
echo 'Only sathsec-zen-api was stopped. PostgreSQL and its volume were not targeted.'
