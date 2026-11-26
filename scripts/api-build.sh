#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
podman build -f backend/Dockerfile -t "$ZEN_API_IMAGE" --target runtime .
