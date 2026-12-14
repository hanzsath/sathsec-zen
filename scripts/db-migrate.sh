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
image_id="$(node scripts/migration-status.mjs select)"
[[ "$image_id" =~ ^(sha256:)?[a-f0-9]{64}$ ]] || { echo 'No immutable migrator image matches the complete source inventory.' >&2; exit 78; }
echo "Running the exact source-matched migration inventory from $image_id."
exec podman run --rm --pull=never --network "$ZEN_NETWORK" --user 1000:70 \
  --env NODE_ENV=production --env ZEN_DB_ROLE=migrator --env DATABASE_NAME=sathsec_zen \
  --volume "$ZEN_ROOT/infra/secrets/migrator-password:/run/secrets/migrator_password:ro,rprivate,rbind" \
  "$image_id" ./node_modules/.bin/prisma migrate deploy --schema backend/prisma/schema.prisma
