#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_verify_db_attachment
zen_require_db_healthy
podman inspect --format 'PostgreSQL healthy: id={{.Id}} image={{.Image}}' "$ZEN_DB"
