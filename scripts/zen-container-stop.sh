#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

case "${1:-}" in
  db) container="$ZEN_DB" ;;
  api) container="$ZEN_API" ;;
  *) echo 'Usage: zen-container-stop.sh db|api' >&2; exit 64 ;;
esac

zen_require_container "$container"
state="$(podman inspect --format '{{.State.Status}}' "$container")"
if [[ "$state" == running ]]; then
  podman stop --time 20 "$container" >/dev/null
fi
