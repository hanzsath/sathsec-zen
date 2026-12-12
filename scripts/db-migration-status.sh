#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless
zen_verify_db_attachment
zen_require_db_healthy

db_environment="$(podman inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$ZEN_DB")"
grep -Fqx 'POSTGRES_DB=sathsec_zen' <<<"$db_environment" || {
  echo 'The configured PostgreSQL container is not the expected SatHSec-Zen database.' >&2
  exit 78
}
[[ -f "$ZEN_ROOT/infra/secrets/migrator-password" && -r "$ZEN_ROOT/infra/secrets/migrator-password" ]] || {
  echo 'The migration credential file is unavailable.' >&2
  exit 78
}

image_id="$(node scripts/migration-status.mjs select)"
[[ "$image_id" =~ ^(sha256:)?[a-f0-9]{64}$ ]] || {
  echo 'The verified migrator did not resolve to an immutable local image ID.' >&2
  exit 78
}
runner="sathsec-zen-migration-status-$(date -u +%Y%m%dT%H%M%S)-$$"
if podman container exists "$runner"; then
  echo 'The migration-status runner name is already in use.' >&2
  exit 78
fi
cleanup() {
  if podman container exists "$runner" 2>/dev/null; then
    podman rm -f "$runner" >/dev/null
  fi
}
trap cleanup EXIT

podman run --rm --pull=never --name "$runner" \
  --label com.sathsec-zen.role=migration-status \
  --network "$ZEN_NETWORK" --user 1000:70 \
  --env NODE_ENV=production --env ZEN_DB_ROLE=migrator --env DATABASE_NAME=sathsec_zen \
  --volume "$ZEN_ROOT/infra/secrets/migrator-password:/run/secrets/migrator_password:ro,rprivate,rbind" \
  "$image_id" ./node_modules/.bin/prisma migrate status --schema backend/prisma/schema.prisma
