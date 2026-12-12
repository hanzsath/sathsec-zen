#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

if [[ "${1:-}" != --approved ]]; then
  echo 'Dry run only. --approved provisions the approved isolated M5.4B test resources.'
  exit 0
fi

readonly DB=sathsec-zen-archive-it-db
readonly NETWORK=sathsec-zen-archive-it-net
readonly VOLUME=sathsec-zen-archive-it-pgdata
readonly DB_NAME=sathsec_zen_archive_it
readonly FRESH_DB=sathsec_zen_archive_it_fresh
readonly DB_IMAGE=docker.io/library/postgres:16-alpine
readonly RUNNER_IMAGE=localhost/sathsec-zen-archive-it-runner:temporary
readonly M4_CONTAINER=sathsec-zen-archive-it-m4-compat
readonly M4_IMAGE="$(podman inspect --format '{{.Image}}' sathsec-zen-api)"
readonly SECRET_DIR="$(pwd)/infra/secrets/archive-it"
readonly MIGRATE_SCRIPT="$(pwd)/infra/archive-it-migrate.sh"
readonly STAGE_SCRIPT="$(pwd)/infra/archive-it-stage-base.sh"
readonly PREFLIGHT_SCRIPT="$(pwd)/scripts/archive-it-db-preflight.mjs"
readonly FIXTURE_SCRIPT="$(pwd)/scripts/archive-it-preserve-fixtures.mjs"
readonly SCHEMA_SCRIPT="$(pwd)/scripts/archive-it-schema-check.mjs"
readonly RUNNER_SCRIPT="$(pwd)/infra/archive-it-runner.sh"
readonly LABEL_PROJECT=io.sathsec.project=sathsec-zen
readonly LABEL_TEST=io.sathsec.purpose=archive-integration-test
readonly REPORT=/tmp/sathsec-zen-m54b-archive-integration.log

for name in "$DB"; do podman container exists "$name" && { echo "Refusing existing container $name" >&2; exit 1; }; done
podman container exists "$M4_CONTAINER" && { echo 'Refusing existing M4 compatibility container.' >&2; exit 1; }
podman network exists "$NETWORK" && { echo 'Refusing existing archive-test network.' >&2; exit 1; }
podman volume exists "$VOLUME" && { echo 'Refusing existing archive-test volume.' >&2; exit 1; }
[[ ! -e "$SECRET_DIR" ]] || { echo 'Refusing existing archive-test credentials.' >&2; exit 1; }
podman image exists "$DB_IMAGE" || { echo 'Local PostgreSQL 16 image unavailable.' >&2; exit 1; }
podman image exists "$M4_IMAGE" || { echo 'Recorded M4 API image unavailable.' >&2; exit 1; }

readonly PROD_DB="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-db)"
readonly PROD_API="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-api)"
readonly PROD_NET="$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')"
readonly PROD_VOL="$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
readonly OTHER_CONTAINERS="$(podman ps --no-trunc --format '{{.ID}} {{.Names}} {{.Image}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" {print}' | sort)"
readonly FRONTEND_HASH="$(find frontend/dist -type f -print0 | sort -z | xargs -0 sha256sum)"
[[ "$PROD_DB" == *'|healthy' && "$PROD_API" == *'|healthy' ]] || { echo 'Production services are unhealthy.' >&2; exit 1; }
[[ "${PROD_DB%%|*}" == a1fa597d* && "${PROD_DB#*|}" == de3a4eab* ]] || { echo 'Production PostgreSQL container or image identity differs from the approved baseline.' >&2; exit 1; }
[[ "${PROD_API%%|*}" == cdcb9d64* && "${PROD_API#*|}" == 608882a8* ]] || { echo 'Production API container or image identity differs from the approved baseline.' >&2; exit 1; }
[[ "$PROD_NET" == *'|true' && -n "$PROD_VOL" ]] || { echo 'Production network or volume baseline failed.' >&2; exit 1; }
[[ "${PROD_NET%%|*}" == 6ae50c8f* && "${PROD_VOL%%|*}" == sathsec-zen-pgdata ]] || { echo 'Production network or volume identity differs from the approved baseline.' >&2; exit 1; }
grep -q '^.*  frontend/dist/index.html$' <<<"$FRONTEND_HASH" || { echo 'Production frontend index is missing.' >&2; exit 1; }
[[ "$(sha256sum frontend/dist/index.html | awk '{print $1}')" == 977dc6b5* ]] || { echo 'Production frontend index checksum differs from the approved baseline.' >&2; exit 1; }
[[ "$(curl --connect-timeout 3 --max-time 8 -s -o /dev/null -w '%{http_code}' https://zen.sath-holdings.com/)" == 200 ]] || { echo 'Production domain check failed.' >&2; exit 1; }
[[ "$(curl --connect-timeout 3 --max-time 8 -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4310/api/v1/health/live)" == 200 ]] || { echo 'Production API liveness failed.' >&2; exit 1; }
[[ "$(curl --connect-timeout 3 --max-time 8 -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4310/api/v1/health/ready)" == 200 ]] || { echo 'Production API readiness failed.' >&2; exit 1; }

NET_ID=''; VOL_MOUNT=''; DB_ID=''; IMAGE_ID=''; SECRETS=0
WORK=''; BASE=''; ARTIFACTS=''; BASE_CONFIG=''
remove_named_test_container() {
  local name="$1" expected="${2:-}" id labels
  if podman container exists "$name"; then
    id="$(podman inspect --format '{{.Id}}' "$name")"
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$name")"
    [[ "$labels" == archive-integration-test ]] || { echo "Refusing to remove unlabelled test container $name" >&2; return 1; }
    [[ -z "$expected" || "$id" == "$expected" ]] || { echo "Refusing to remove changed test container $name" >&2; return 1; }
    podman rm --force "$name" >/dev/null
  fi
}
verify_production() {
  local db api net vol others frontend domain live ready
  db="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-db)"
  api="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-api)"
  net="$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')"
  vol="$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
  others="$(podman ps --no-trunc --format '{{.ID}} {{.Names}} {{.Image}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" && $2 !~ /^sathsec-zen-archive-it-/ {print}' | sort)"
  frontend="$(find frontend/dist -type f -print0 | sort -z | xargs -0 sha256sum)"
  domain="$(curl --connect-timeout 3 --max-time 8 -s -o /dev/null -w '%{http_code}' https://zen.sath-holdings.com/ || true)"
  live="$(curl --connect-timeout 3 --max-time 8 -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4310/api/v1/health/live || true)"
  ready="$(curl --connect-timeout 3 --max-time 8 -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4310/api/v1/health/ready || true)"
  [[ "$db" == "$PROD_DB" && "$api" == "$PROD_API" && "$net" == "$PROD_NET" && "$vol" == "$PROD_VOL" && "$others" == "$OTHER_CONTAINERS" && "$frontend" == "$FRONTEND_HASH" && "$domain" == 200 && "$live" == 200 && "$ready" == 200 ]]
}
cleanup() {
  local rc=$? current label mount net
  trap - EXIT
  remove_named_test_container "$M4_CONTAINER" "${M4_ID:-}" || rc=1
  if podman container exists "$DB"; then
    current="$(podman inspect --format '{{.Id}}' "$DB")"
    label="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$DB")"
    mount="$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB" | xargs)"
    net="$(podman inspect --format '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB" | xargs)"
    if [[ "$current" == "$DB_ID" && "$label" == archive-integration-test && "$mount" == "$VOLUME /var/lib/postgresql/data" && "$net" == "$NETWORK" ]]; then
      podman rm --force "$DB" >/dev/null || rc=1
    else
      echo 'Refusing to remove database container with unexpected identity or isolation.' >&2; rc=1
    fi
  fi
  if podman volume exists "$VOLUME"; then
    current="$(podman volume inspect "$VOLUME" --format '{{.Mountpoint}}')"; label="$(podman volume inspect "$VOLUME" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current" == "$VOL_MOUNT" && "$label" == archive-integration-test ]] && podman volume rm "$VOLUME" >/dev/null || { echo 'Refusing unexpected archive test volume removal.' >&2; rc=1; }
  fi
  if podman network exists "$NETWORK"; then
    current="$(podman network inspect "$NETWORK" --format '{{.Id}}')"; label="$(podman network inspect "$NETWORK" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current" == "$NET_ID" && "$label" == archive-integration-test ]] && podman network rm "$NETWORK" >/dev/null || { echo 'Refusing unexpected archive test network removal.' >&2; rc=1; }
  fi
  if [[ -n "$IMAGE_ID" ]] && podman image exists "$RUNNER_IMAGE"; then
    [[ "$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')" == "$IMAGE_ID" ]] && podman rmi "$RUNNER_IMAGE" >/dev/null || { echo 'Refusing changed archive test image removal.' >&2; rc=1; }
  fi
  if [[ "$SECRETS" == 1 && -d "$SECRET_DIR" && ! -L "$SECRET_DIR" ]]; then
    for n in admin-password bootstrap-password migrator-password runtime-password m4-password; do
      f="$SECRET_DIR/$n"
      if [[ -e "$f" ]]; then [[ -f "$f" && ! -L "$f" && "$(stat -c '%a' "$f")" == 640 ]] && rm -- "$f" || rc=1; fi
    done
    rmdir "$SECRET_DIR" || rc=1
  fi
  if [[ -n "$WORK" ]]; then [[ "$WORK" == /tmp/sathsec-zen-m54b.* && -d "$WORK" ]] && rm -rf -- "$WORK" || rc=1; fi
  verify_production || { echo 'Production or unrelated infrastructure changed during isolated testing.' >&2; rc=1; }
  exit "$rc"
}

WORK="$(mktemp -d /tmp/sathsec-zen-m54b.XXXXXX)"
chmod 700 "$WORK"
trap cleanup EXIT
BASE="$WORK/base-migrations"
ARTIFACTS="$WORK/artifacts"
BASE_CONFIG="$WORK/prisma.base.config.ts"
mkdir -p -m 700 "$BASE/migrations" "$ARTIFACTS"
SECRETS=1
node scripts/prepare-archive-it-secrets.mjs --approved
podman network create --internal --label "$LABEL_PROJECT" --label "$LABEL_TEST" "$NETWORK" >/dev/null
NET_ID="$(podman network inspect "$NETWORK" --format '{{.Id}}')"
[[ "$(podman network inspect "$NETWORK" --format '{{.Internal}}')" == true ]] || { echo 'Test network must be internal.' >&2; exit 1; }
podman volume create --label "$LABEL_PROJECT" --label "$LABEL_TEST" "$VOLUME" >/dev/null
VOL_MOUNT="$(podman volume inspect "$VOLUME" --format '{{.Mountpoint}}')"
cp backend/prisma/schema.prisma "$BASE/schema.prisma"
cp backend/prisma/migrations/migration_lock.toml "$BASE/migrations/"
for name in 20261126100000_initial 20261126110000_restrict_prisma_metadata 20261126120000_auth_session_controls; do cp -R "backend/prisma/migrations/$name" "$BASE/migrations/"; done
cat > "$BASE_CONFIG" <<'CONFIG'
import { defineConfig, env } from 'prisma/config';
export default defineConfig({ schema: '/workspace/backend/prisma-base/schema.prisma', migrations: { path: '/workspace/backend/prisma-base/migrations' }, datasource: { url: env('DATABASE_URL') } });
CONFIG
podman build --target build --label "$LABEL_PROJECT" --label "$LABEL_TEST" -f backend/Dockerfile -t "$RUNNER_IMAGE" .
IMAGE_ID="$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')"
podman run -d --name "$DB" --network "$NETWORK" --network-alias sathsec-zen-db --restart=no --memory=1g --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
  -v "$VOLUME:/var/lib/postgresql/data:Z" -v "$(pwd)/infra/postgres/archive-it-init/10-create-roles.sh:/docker-entrypoint-initdb.d/10-create-roles.sh:ro,Z" \
  -v "$SECRET_DIR/admin-password:/run/secrets/archive_it_admin_password:ro,Z" -v "$SECRET_DIR/bootstrap-password:/run/secrets/archive_it_bootstrap_password:ro,Z" \
  -v "$SECRET_DIR/migrator-password:/run/secrets/archive_it_migrator_password:ro,Z" -v "$SECRET_DIR/runtime-password:/run/secrets/archive_it_runtime_password:ro,Z" \
  -v "$SECRET_DIR/m4-password:/run/secrets/archive_it_m4_password:ro,Z" \
  -e POSTGRES_DB="$DB_NAME" -e POSTGRES_USER=sathsec_zen_archive_it_admin -e POSTGRES_PASSWORD_FILE=/run/secrets/archive_it_admin_password \
  --health-cmd "pg_isready -U sathsec_zen_archive_it_admin -d $DB_NAME" --health-interval=5s --health-timeout=3s --health-retries=12 --health-start-period=10s "$DB_IMAGE" >/dev/null
DB_ID="$(podman inspect --format '{{.Id}}' "$DB")"
[[ -z "$(podman port "$DB")" ]] || { echo 'PostgreSQL unexpectedly publishes a host port.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB" | xargs)" == "$NETWORK" ]] || { echo 'PostgreSQL has unexpected network attachment.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB" | xargs)" == "$VOLUME /var/lib/postgresql/data" ]] || { echo 'PostgreSQL volume mismatch.' >&2; exit 1; }
for attempt in $(seq 1 60); do [[ "$(podman inspect --format '{{.State.Health.Status}}' "$DB" 2>/dev/null || true)" == healthy ]] && break; sleep 2; done
[[ "$(podman inspect --format '{{.State.Health.Status}}' "$DB")" == healthy ]] || { echo 'Isolated PostgreSQL failed health check.' >&2; exit 1; }

podman run --rm --network "$NETWORK" --memory=1g --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
  -v "$STAGE_SCRIPT:/run/archive-it-stage-base.sh:ro,Z" -v "$PREFLIGHT_SCRIPT:/run/archive-it-db-preflight.mjs:ro,Z" -v "$BASE:/workspace/backend/prisma-base:ro,Z" -v "$BASE_CONFIG:/workspace/prisma.base.config.ts:ro,Z" \
  -v "$SECRET_DIR/migrator-password:/run/secrets/archive_it_migrator_password:ro,Z" -e ZEN_ARCHIVE_IT_APPROVED=yes -e NODE_ENV=test \
  --entrypoint /bin/sh "$RUNNER_IMAGE" /run/archive-it-stage-base.sh

run_fixtures() {
  local mode="$1"
  podman run --rm --network "$NETWORK" --memory=512m --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
    -v "$PREFLIGHT_SCRIPT:/run/archive-it-db-preflight.mjs:ro,Z" -v "$FIXTURE_SCRIPT:/run/archive-it-preserve-fixtures.mjs:ro,Z" -v "$ARTIFACTS:/run/archive-artifacts:Z" \
    -v "$SECRET_DIR/runtime-password:/run/secrets/archive_it_runtime_password:ro,Z" -e ZEN_ARCHIVE_IT_APPROVED=yes -e ZEN_ARCHIVE_IT_PROFILE=m54b-archive -e NODE_ENV=test \
    --entrypoint /bin/sh "$RUNNER_IMAGE" -c "p=\$(cat /run/secrets/archive_it_runtime_password); export DATABASE_URL=postgresql://sathsec_zen_timetable_it_runtime:\${p}@sathsec-zen-archive-it-db:5432/sathsec_zen_archive_it?schema=public; unset p; node /run/archive-it-db-preflight.mjs runtime; node /run/archive-it-preserve-fixtures.mjs $mode"
}
run_fixtures create

podman run --rm --network "$NETWORK" --memory=1g --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
  -v "$MIGRATE_SCRIPT:/run/archive-it-migrate.sh:ro,Z" -v "$PREFLIGHT_SCRIPT:/run/archive-it-db-preflight.mjs:ro,Z" -v "$SECRET_DIR/migrator-password:/run/secrets/archive_it_migrator_password:ro,Z" \
  -e ZEN_ARCHIVE_IT_APPROVED=yes -e NODE_ENV=test --entrypoint /bin/sh "$RUNNER_IMAGE" /run/archive-it-migrate.sh
run_fixtures compare-and-clean

podman run --rm --network "$NETWORK" --memory=1g --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
  -v "$MIGRATE_SCRIPT:/run/archive-it-migrate.sh:ro,Z" -v "$PREFLIGHT_SCRIPT:/run/archive-it-db-preflight.mjs:ro,Z" -v "$SECRET_DIR/migrator-password:/run/secrets/archive_it_migrator_password:ro,Z" \
  -e ZEN_ARCHIVE_IT_APPROVED=yes -e ZEN_ARCHIVE_IT_DATABASE=fresh -e NODE_ENV=test --entrypoint /bin/sh "$RUNNER_IMAGE" /run/archive-it-migrate.sh
podman run --rm --network "$NETWORK" --memory=512m --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
  -v "$PREFLIGHT_SCRIPT:/run/archive-it-db-preflight.mjs:ro,Z" -v "$SCHEMA_SCRIPT:/run/archive-it-schema-check.mjs:ro,Z" -v "$SECRET_DIR/runtime-password:/run/secrets/archive_it_runtime_password:ro,Z" \
  -e ZEN_ARCHIVE_IT_APPROVED=yes -e ZEN_ARCHIVE_IT_DATABASE=fresh -e NODE_ENV=test \
  --entrypoint /bin/sh "$RUNNER_IMAGE" -c 'p="$(cat /run/secrets/archive_it_runtime_password)"; export DATABASE_URL="postgresql://sathsec_zen_timetable_it_runtime:${p}@sathsec-zen-archive-it-db:5432/sathsec_zen_archive_it_fresh?schema=public"; unset p; node /run/archive-it-db-preflight.mjs runtime; node /run/archive-it-schema-check.mjs fresh'

podman run --rm --network "$NETWORK" --memory=1g --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
  -v "$PREFLIGHT_SCRIPT:/run/archive-it-db-preflight.mjs:ro,Z" -v "$SCHEMA_SCRIPT:/run/archive-it-schema-check.mjs:ro,Z" -v "$SECRET_DIR/runtime-password:/run/secrets/archive_it_runtime_password:ro,Z" \
  -v "$SECRET_DIR/bootstrap-password:/run/secrets/archive_it_bootstrap_password:ro,Z" -e ZEN_ARCHIVE_IT_APPROVED=yes -e ZEN_ARCHIVE_IT_PROFILE=m54b-archive -e NODE_ENV=test \
  --entrypoint /bin/sh "$RUNNER_IMAGE" -c 'p="$(cat /run/secrets/archive_it_runtime_password)"; export DATABASE_URL="postgresql://sathsec_zen_timetable_it_runtime:${p}@sathsec-zen-archive-it-db:5432/sathsec_zen_archive_it?schema=public"; unset p; node /run/archive-it-db-preflight.mjs runtime; node /run/archive-it-schema-check.mjs main'

M4_ENV="$WORK/m4-runtime.env"
umask 077
cat > "$M4_ENV" <<EOF
NODE_ENV=production
API_PORT=4000
LOG_LEVEL=info
APP_ORIGIN=https://zen.sath-holdings.com
FRONTEND_ORIGIN=https://zen.sath-holdings.com
TRUSTED_ORIGINS=https://zen.sath-holdings.com
COOKIE_SECURE=true
ZEN_DB_ROLE=app
DATABASE_NAME=${FRESH_DB}
EOF
unset runtime_password
podman run --detach --name "$M4_CONTAINER" --network "$NETWORK" --restart=no --memory=512m --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
  --user 1000:70 --volume "$SECRET_DIR/m4-password:/run/secrets/app_password:ro,Z" --env-file "$M4_ENV" "$M4_IMAGE" >/dev/null
M4_ID="$(podman inspect --format '{{.Id}}' "$M4_CONTAINER")"
for attempt in $(seq 1 30); do
  if podman exec "$M4_CONTAINER" node -e "Promise.all(['live','ready'].map(x=>fetch('http://127.0.0.1:4000/api/v1/health/'+x))).then(rs=>process.exit(rs.every(r=>r.status===200)?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then break; fi
  if [[ "$(podman inspect --format '{{.State.Status}}' "$M4_CONTAINER" 2>/dev/null || true)" != running ]]; then
    podman inspect --format 'Isolated M4 runtime exit metadata: exit={{.State.ExitCode}} oom={{.State.OOMKilled}} error={{.State.Error}}' "$M4_CONTAINER" >&2
    podman logs --tail 20 "$M4_CONTAINER" 2>&1 | sed -E 's#(postgres(ql)?://[^:/]+:)[^@/]+@#\1[redacted]@#g; s#((PASSWORD|TOKEN|DATABASE_URL)=)[^[:space:]]+#\1[redacted]#Ig' >&2 || true
    echo 'Isolated M4 runtime exited.' >&2
    exit 1
  fi
  sleep 2
done
podman exec "$M4_CONTAINER" node -e "Promise.all(['live','ready'].map(x=>fetch('http://127.0.0.1:4000/api/v1/health/'+x))).then(rs=>{if(rs.some(r=>r.status!==200))process.exit(1);console.log('Isolated M4 API liveness/readiness: HTTP 200')}).catch(()=>process.exit(1))"
remove_named_test_container "$M4_CONTAINER" "$M4_ID"
M4_ID=''

podman run --rm --network "$NETWORK" --memory=1g --cpus=1.0 --label "$LABEL_PROJECT" --label "$LABEL_TEST" \
  -v "$RUNNER_SCRIPT:/run/archive-it-runner.sh:ro,Z" -v "$PREFLIGHT_SCRIPT:/run/archive-it-db-preflight.mjs:ro,Z" \
  -v "$SECRET_DIR/bootstrap-password:/run/secrets/archive_it_bootstrap_password:ro,Z" -v "$SECRET_DIR/runtime-password:/run/secrets/archive_it_runtime_password:ro,Z" \
  -e ZEN_ARCHIVE_IT_APPROVED=yes -e ZEN_ARCHIVE_IT_PROFILE=m54b-archive -e ZEN_TIMETABLE_IT_APPROVED=yes -e NODE_ENV=test -e LOG_LEVEL=silent -e TRUSTED_ORIGINS=http://localhost:5174 \
  --entrypoint /bin/sh "$RUNNER_IMAGE" /run/archive-it-runner.sh 2>&1 | tee "$REPORT"

verify_production || { echo 'Production baseline changed before cleanup.' >&2; exit 1; }
echo 'M5.4B tests complete. Trap cleanup removes only the exact archive test DB, network, volume, image, credentials and artifacts.'
