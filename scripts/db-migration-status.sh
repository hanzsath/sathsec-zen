#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_verify_db_attachment
zen_require_db_healthy
exec podman-compose -p sathsec-zen -f infra/compose.yml run --no-deps --rm migrate npx prisma migrate status --schema backend/prisma/schema.prisma
