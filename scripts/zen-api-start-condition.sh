#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

if zen_api_recovery_inhibited; then
  echo 'API start is intentionally inhibited by an explicit stop or deployment.'
  exit 1 # ExecCondition exit 1 skips this start without counting a service failure.
fi
