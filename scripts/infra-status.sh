#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
echo 'SatHSec-Zen services (read-only):'
for name in "$ZEN_DB" "$ZEN_API"; do
  if podman container exists "$name"; then
    podman inspect --format '{{.Name}} state={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}} image={{.Image}} id={{.Id}}' "$name"
  else
    printf '%s is missing\n' "$name"
  fi
done
if podman network exists "$ZEN_NETWORK"; then
  podman network inspect --format 'network={{.Name}} id={{.Id}} internal={{.Internal}}' "$ZEN_NETWORK"
else
  printf 'network %s is missing\n' "$ZEN_NETWORK"
fi
if podman volume exists "$ZEN_VOLUME"; then
  podman volume inspect --format 'volume={{.Name}} driver={{.Driver}} mountpoint={{.Mountpoint}}' "$ZEN_VOLUME"
else
  printf 'volume %s is missing\n' "$ZEN_VOLUME"
fi
