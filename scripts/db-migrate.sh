#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
if [[ "${1:-}" != --approved ]]; then
  echo 'This command applies pending migrations. Re-run with --approved only after reviewing the migration and receiving approval.' >&2
  exit 64
fi
zen_verify_db_attachment
zen_require_db_healthy
exec podman-compose -p sathsec-zen -f infra/compose.yml run --no-deps --rm migrate
