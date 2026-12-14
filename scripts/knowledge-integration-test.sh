#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

if [[ "${1:-}" != --approved ]]; then
  echo 'Dry run only. The owner approved a dedicated disposable Knowledge PostgreSQL 16 environment; execute with --approved.'
  exit 0
fi
migration_only=0
if [[ "${2:-}" == --migration-only ]]; then migration_only=1; elif [[ "${2:-}" == --compat-only ]]; then migration_only=2; fi

readonly DB_CONTAINER=sathsec-zen-knowledge-it-db
readonly MIGRATION_CONTAINER=sathsec-zen-knowledge-it-migrate
readonly RUNNER_CONTAINER=sathsec-zen-knowledge-it-runner
readonly MIGRATION_CHECKS_CONTAINER=sathsec-zen-knowledge-it-migration-checks
readonly M16_COMPAT_CONTAINER=sathsec-zen-m10-it-m16-api
readonly M16_PROBE_CONTAINER=sathsec-zen-m10-it-m16-probe
readonly M16_IMAGE=8fd821e36bd169e219df34ee00ea9f6e4d0bcdf827d48ffb9d27c837110de211
readonly DB_NAME=sathsec_zen_knowledge_it
readonly DB_NETWORK=sathsec-zen-knowledge-it-net
readonly DB_VOLUME=sathsec-zen-knowledge-it-pgdata
readonly DB_IMAGE=docker.io/library/postgres:16-alpine
readonly RUNNER_IMAGE=localhost/sathsec-zen-migrator:m94-training-20261214
readonly RUNNER_IMAGE_ID=f583b016de4796b43f948a64dc2f97010ccf2560fbcf2a0e3af514a218a0d0db
readonly RUNNER_BACKEND="$(mktemp -d /tmp/sathsec-zen-knowledge-backend.XXXXXX)"
readonly RUNNER_CONFIGS="$(mktemp -d /tmp/sathsec-zen-knowledge-configs.XXXXXX)"
readonly SECRET_DIR="$(pwd)/infra/secrets/knowledge-it"
readonly STORAGE_DIR="$(mktemp -d /tmp/sathsec-zen-knowledge-it-storage.XXXXXX)"
readonly M16_MAINTENANCE_FILE="$STORAGE_DIR/m16-maintenance"
readonly M16_STORAGE_DIR="$STORAGE_DIR/m16-storage"
readonly INIT_SCRIPT="$(pwd)/infra/postgres/knowledge-it-init/10-create-roles.sh"
readonly MIGRATE_SCRIPT="$(pwd)/scripts/knowledge-it-migrate.sh"
readonly PREFLIGHT_SCRIPT="$(pwd)/scripts/knowledge-it-db-preflight.mjs"
readonly BOOTSTRAP_GRANTS_SCRIPT="$(pwd)/scripts/knowledge-it-bootstrap-grants.mjs"
readonly MIGRATION_CHECKS_SCRIPT="$(pwd)/scripts/knowledge-it-migration-checks.mjs"
readonly M16_COMPAT_SCRIPT="$(pwd)/scripts/knowledge-m9-compat-test.mjs"
readonly TEST_RUNNER_SCRIPT="$(pwd)/scripts/knowledge-it-runner.sh"
readonly PROJECT_LABEL=io.sathsec.project=sathsec-zen
readonly TEST_LABEL=io.sathsec.purpose=knowledge-integration-test

for resource in "$DB_CONTAINER" "$MIGRATION_CONTAINER" "$RUNNER_CONTAINER" "$MIGRATION_CHECKS_CONTAINER" "$M16_COMPAT_CONTAINER" "$M16_PROBE_CONTAINER"; do
  podman container exists "$resource" && { echo "Refusing to reuse container name $resource." >&2; exit 1; }
done
podman network exists "$DB_NETWORK" && { echo "Refusing to reuse network name $DB_NETWORK." >&2; exit 1; }
podman volume exists "$DB_VOLUME" && { echo "Refusing to reuse volume name $DB_VOLUME." >&2; exit 1; }
[[ ! -e "$SECRET_DIR" ]] || { echo 'Refusing pre-existing Knowledge test credential directory.' >&2; exit 1; }
podman image exists "$DB_IMAGE" || { echo 'Local PostgreSQL 16 image is unavailable; refusing an implicit pull.' >&2; exit 1; }
podman image exists "$M16_IMAGE" || { echo 'The exact deployed M16 image is unavailable locally; refusing an implicit pull.' >&2; exit 1; }
[[ "$(podman image inspect "$M16_IMAGE" --format '{{.Id}}')" == "$M16_IMAGE" ]] || { echo 'M16 compatibility image identity does not match the authorized release.' >&2; exit 1; }
podman image exists "$RUNNER_IMAGE" || { echo 'The existing M9 migrator test runtime image is unavailable; refusing an implicit pull.' >&2; exit 1; }
[[ "$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')" == "$RUNNER_IMAGE_ID" ]] || { echo 'The existing M9 migrator test runtime image differs from the verified no-install baseline.' >&2; exit 1; }
chmod 0777 "$RUNNER_BACKEND"
chmod 0777 "$RUNNER_CONFIGS"
mkdir -p "$RUNNER_BACKEND/node_modules"; chmod 0777 "$RUNNER_BACKEND/node_modules"
cp backend/package.json backend/vitest.integration.config.ts backend/vitest.setup.ts "$RUNNER_BACKEND/"
readonly RUNNER_MOUNTS=(
  --volume "$RUNNER_BACKEND:/workspace/backend:Z"
  --volume "$RUNNER_CONFIGS:/workspace/.knowledge-it-configs:Z"
  --volume "$(pwd)/backend/src:/workspace/backend/src:ro,Z"
  --volume "$(pwd)/backend/prisma:/workspace/backend/prisma:ro,Z"
  --volume "$(pwd)/frontend/package.json:/workspace/frontend/package.json:ro,Z"
  --volume "$(pwd)/package.json:/workspace/package.json:ro,Z"
  --volume "$(pwd)/package-lock.json:/workspace/package-lock.json:ro,Z"
  --volume "$(pwd)/prisma.config.ts:/workspace/prisma.config.ts:ro,Z"
  --volume "$(pwd)/scripts:/workspace/scripts:ro,Z"
  --volume "$(pwd)/node_modules/.prisma/client:/workspace/node_modules/.prisma/client:ro,Z"
  --volume "$(pwd)/node_modules/fflate:/workspace/node_modules/fflate:ro,Z"
  --volume "$(pwd)/backend/node_modules/cookie:/workspace/backend/node_modules/cookie:ro,Z"
)

readonly PROD_DB_BEFORE="$(podman inspect --format '{{.Id}}|{{.Image}}|{{json .HostConfig.PortBindings}}' sathsec-zen-db)"
readonly PROD_API_BEFORE="$(podman inspect --format '{{.Id}}|{{.Image}}|{{json .HostConfig.PortBindings}}' sathsec-zen-api)"
readonly PROD_NET_BEFORE="$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')"
readonly PROD_VOL_BEFORE="$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
readonly PROD_FRONTEND_BEFORE="$(find frontend/dist -type f -print0 | sort -z | xargs -0 sha256sum)"
readonly UNRELATED_BEFORE="$(podman ps --no-trunc --format '{{.ID}} {{.Names}} {{.Image}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" {print}' | sort)"
[[ "$PROD_API_BEFORE" == *'127.0.0.1'*'4310'* ]] || { echo 'Production API binding differs from the verified loopback baseline.' >&2; exit 1; }
[[ -z "$(podman port sathsec-zen-db)" ]] || { echo 'Production PostgreSQL unexpectedly publishes a port.' >&2; exit 1; }

m9_container_id=''; test_db_id=''; test_network_id=''; test_volume_name=''; test_volume_mount=''; migration_id=''; secrets_created=0; cleanup_enabled=0
verify_production_unchanged() {
  [[ "$(podman inspect --format '{{.Id}}|{{.Image}}|{{json .HostConfig.PortBindings}}' sathsec-zen-db)" == "$PROD_DB_BEFORE" &&
     "$(podman inspect --format '{{.Id}}|{{.Image}}|{{json .HostConfig.PortBindings}}' sathsec-zen-api)" == "$PROD_API_BEFORE" &&
     "$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')" == "$PROD_NET_BEFORE" &&
     "$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')" == "$PROD_VOL_BEFORE" &&
     "$(find frontend/dist -type f -print0 | sort -z | xargs -0 sha256sum)" == "$PROD_FRONTEND_BEFORE" &&
      "$(podman ps --no-trunc --format '{{.ID}} {{.Names}} {{.Image}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" && $2 != "sathsec-zen-knowledge-it-db" && $2 != "sathsec-zen-knowledge-it-migrate" && $2 != "sathsec-zen-knowledge-it-runner" && $2 != "sathsec-zen-knowledge-it-migration-checks" && $2 != "sathsec-zen-m10-it-m16-api" && $2 != "sathsec-zen-m10-it-m16-probe" {print}' | sort)" == "$UNRELATED_BEFORE" ]]
}
cleanup() {
  local status=$?
  local current label mounts networks
  trap - EXIT
  if [[ "$status" != 0 ]] && podman container exists "$DB_CONTAINER"; then
    podman logs --tail 5 "$DB_CONTAINER" 2>&1 | sed -E 's#(postgres(ql)?://[^:/]+:)[^@/]+@#\1[redacted]@#g; s#((PASSWORD|TOKEN|DATABASE_URL)=)[^[:space:]]+#\1[redacted]#Ig' >&2 || true
  fi
  if [[ "$status" != 0 ]] && podman container exists "$M16_COMPAT_CONTAINER"; then
    podman logs --tail 35 "$M16_COMPAT_CONTAINER" 2>&1 | sed -E 's#(postgres(ql)?://[^:/]+:)[^@/]+@#\1[redacted]@#g; s#((PASSWORD|TOKEN|DATABASE_URL)=)[^[:space:]]+#\1[redacted]#Ig' >&2 || true
  fi
  for resource in "$RUNNER_CONTAINER" "$MIGRATION_CONTAINER" "$MIGRATION_CHECKS_CONTAINER" "$M16_PROBE_CONTAINER" "$M16_COMPAT_CONTAINER"; do
    if podman container exists "$resource"; then
      label="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$resource")"
      if [[ "$resource" == "$M16_COMPAT_CONTAINER" ]]; then
        current="$(podman inspect --format '{{.Id}}|{{.Image}}|{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$resource" | xargs)"
        if [[ -n "$m9_container_id" && "$current" == "$m9_container_id|$M16_IMAGE|$DB_NETWORK" && "$label" == knowledge-integration-test ]]; then podman rm --force "$resource" >/dev/null || status=1
        else echo 'Refusing cleanup of M16 compatibility container with an unexpected identity.' >&2; status=1; fi
      elif [[ "$label" == knowledge-integration-test ]]; then podman rm --force "$resource" >/dev/null || status=1
      else echo "Refusing cleanup of unexpected $resource." >&2; status=1; fi
    fi
  done
  if podman container exists "$DB_CONTAINER"; then
    current="$(podman inspect --format '{{.Id}}' "$DB_CONTAINER")"
    label="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$DB_CONTAINER")"
    mounts="$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB_CONTAINER" | xargs)"
    networks="$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB_CONTAINER" | xargs)"
    if [[ "$current" == "$test_db_id" && "$label" == knowledge-integration-test && "$mounts" == "$DB_VOLUME /var/lib/postgresql/data" && "$networks" == "$DB_NETWORK" ]]; then podman rm --force "$DB_CONTAINER" >/dev/null || status=1
    else echo 'Refusing cleanup of isolated DB with unexpected identity.' >&2; status=1; fi
  fi
  if podman volume exists "$DB_VOLUME"; then
    current="$(podman volume inspect "$DB_VOLUME" --format '{{.Name}}')"
    label="$(podman volume inspect "$DB_VOLUME" --format '{{index .Labels "io.sathsec.purpose"}}')"
    mount="$(podman volume inspect "$DB_VOLUME" --format '{{.Mountpoint}}')"
    if [[ "$current" == "$test_volume_name" && "$label" == knowledge-integration-test && "$mount" == "$test_volume_mount" ]]; then podman volume rm "$DB_VOLUME" >/dev/null || status=1
    else echo 'Refusing cleanup of unexpected isolated volume.' >&2; status=1; fi
  fi
  if podman network exists "$DB_NETWORK"; then
    current="$(podman network inspect "$DB_NETWORK" --format '{{.Id}}')"
    label="$(podman network inspect "$DB_NETWORK" --format '{{index .Labels "io.sathsec.purpose"}}')"
    if [[ "$current" == "$test_network_id" && "$label" == knowledge-integration-test && "$(podman network inspect "$DB_NETWORK" --format '{{.Internal}}')" == true ]]; then podman network rm "$DB_NETWORK" >/dev/null || status=1
    else echo 'Refusing cleanup of unexpected isolated network.' >&2; status=1; fi
  fi
  if [[ "$secrets_created" == 1 && -d "$SECRET_DIR" && ! -L "$SECRET_DIR" ]]; then
    local secrets_valid=1
    [[ "$(stat -c '%a' "$SECRET_DIR")" == 700 ]] || secrets_valid=0
    for secret in bootstrap-password migrator-password runtime-password; do
      [[ -f "$SECRET_DIR/$secret" && ! -L "$SECRET_DIR/$secret" && "$(stat -c '%a' "$SECRET_DIR/$secret")" == 640 && "$(podman unshare stat -c '%g' "$SECRET_DIR/$secret")" == 70 ]] || secrets_valid=0
    done
    if [[ "$secrets_valid" == 1 ]]; then rm -- "$SECRET_DIR"/* && rmdir -- "$SECRET_DIR"; else echo 'Retained test credentials because their exact file identity or permissions changed.' >&2; status=1; fi
  fi
  [[ -d "$STORAGE_DIR" && ! -L "$STORAGE_DIR" ]] && rm -rf -- "$STORAGE_DIR"
  [[ -d "$RUNNER_BACKEND" && ! -L "$RUNNER_BACKEND" ]] && podman unshare rm -rf -- "$RUNNER_BACKEND"
  [[ -d "$RUNNER_CONFIGS" && ! -L "$RUNNER_CONFIGS" ]] && podman unshare rm -rf -- "$RUNNER_CONFIGS"
  verify_production_unchanged || { echo 'Production or unrelated resource identity changed during isolated verification.' >&2; status=1; }
  exit "$status"
}
node scripts/prepare-knowledge-it-secrets.mjs
secrets_created=1
cleanup_enabled=1
trap cleanup EXIT
chmod 700 "$STORAGE_DIR"
: > "$M16_MAINTENANCE_FILE"
chmod 644 "$M16_MAINTENANCE_FILE"
mkdir -m 700 "$M16_STORAGE_DIR"
podman unshare chown 1000:70 "$M16_STORAGE_DIR"

podman network create --internal --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$DB_NETWORK" >/dev/null
test_network_id="$(podman network inspect "$DB_NETWORK" --format '{{.Id}}')"
[[ "$(podman network inspect "$DB_NETWORK" --format '{{.Internal}}')" == true ]]
podman volume create --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$DB_VOLUME" >/dev/null
test_volume_name="$(podman volume inspect "$DB_VOLUME" --format '{{.Name}}')"
test_volume_mount="$(podman volume inspect "$DB_VOLUME" --format '{{.Mountpoint}}')"

echo "Using pre-existing M9 migrator image $RUNNER_IMAGE_ID and the generated M14 Prisma client; no package installation is performed."

podman run --detach --name "$DB_CONTAINER" --network "$DB_NETWORK" --restart=no --memory=1g --cpus=1.0 \
  --network-alias sathsec-zen-db \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" --volume "$DB_VOLUME:/var/lib/postgresql/data:Z" \
  --volume "$INIT_SCRIPT:/docker-entrypoint-initdb.d/10-create-roles.sh:ro,Z" \
  --volume "$SECRET_DIR/bootstrap-password:/run/secrets/knowledge_it_bootstrap_password:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/knowledge_it_migrator_password:ro,Z" \
  --volume "$SECRET_DIR/runtime-password:/run/secrets/knowledge_it_runtime_password:ro,Z" \
  --env POSTGRES_DB="$DB_NAME" --env POSTGRES_USER=sathsec_zen_knowledge_it_admin \
  --env POSTGRES_PASSWORD_FILE=/run/secrets/knowledge_it_bootstrap_password \
  "$DB_IMAGE" >/dev/null
test_db_id="$(podman inspect --format '{{.Id}}' "$DB_CONTAINER")"
[[ -z "$(podman port "$DB_CONTAINER")" ]] || { echo 'Isolated PostgreSQL unexpectedly has a published port.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB_CONTAINER" | xargs)" == "$DB_NETWORK" ]] || { echo 'Isolated PostgreSQL network attachment does not match.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB_CONTAINER" | xargs)" == "$DB_VOLUME /var/lib/postgresql/data" ]] || { echo 'Isolated PostgreSQL volume identity does not match.' >&2; exit 1; }
db_ready=0
for attempt in $(seq 1 60); do
  if podman exec "$DB_CONTAINER" pg_isready -U sathsec_zen_knowledge_it_admin -d postgres >/dev/null 2>&1 &&
      podman exec "$DB_CONTAINER" psql -U sathsec_zen_knowledge_it_admin -d postgres -Atqc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" 2>/dev/null | grep -qx 1 &&
      podman exec "$DB_CONTAINER" pg_isready -U sathsec_zen_knowledge_it_admin -d "$DB_NAME" >/dev/null 2>&1; then db_ready=1; break; fi
  sleep 1
done
[[ "$db_ready" == 1 ]] || { echo 'Isolated PostgreSQL database did not reach bounded readiness.' >&2; exit 1; }

podman run --rm --name "$MIGRATION_CONTAINER" --network "$DB_NETWORK" --workdir /workspace --user 1000:70 --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  "${RUNNER_MOUNTS[@]}" \
  --volume "$MIGRATE_SCRIPT:/run/knowledge-it-migrate.sh:ro,Z" --volume "$PREFLIGHT_SCRIPT:/workspace/scripts/knowledge-it-db-preflight.mjs:ro,Z" \
  --volume "$BOOTSTRAP_GRANTS_SCRIPT:/workspace/scripts/knowledge-it-bootstrap-grants.mjs:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/knowledge_it_migrator_password:ro,Z" \
  --env ZEN_KNOWLEDGE_IT_APPROVED=yes --env NODE_ENV=test --entrypoint /bin/sh "$RUNNER_IMAGE" /run/knowledge-it-migrate.sh

if [[ "$migration_only" == 0 ]]; then
  podman run --rm --name "$RUNNER_CONTAINER" --network "$DB_NETWORK" --workdir /workspace --user 1000:70 --memory=1g --cpus=1.0 \
    --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
    "${RUNNER_MOUNTS[@]}" \
    --volume "$TEST_RUNNER_SCRIPT:/run/knowledge-it-runner.sh:ro,Z" --volume "$PREFLIGHT_SCRIPT:/workspace/scripts/knowledge-it-db-preflight.mjs:ro,Z" \
    --volume "$SECRET_DIR/bootstrap-password:/run/secrets/knowledge_it_bootstrap_password:ro,Z" \
    --volume "$SECRET_DIR/migrator-password:/run/secrets/knowledge_it_migrator_password:ro,Z" \
    --volume "$SECRET_DIR/runtime-password:/run/secrets/knowledge_it_runtime_password:ro,Z" \
    --volume "$(pwd)/backend/src/modules/knowledge/knowledge.db.integration.ts:/workspace/backend/src/modules/knowledge/knowledge.db.integration.ts:ro,Z" \
    --env ZEN_KNOWLEDGE_IT_APPROVED=yes --env NODE_ENV=test --env LOG_LEVEL=silent \
    --env APP_ORIGIN=http://localhost:5174 --env FRONTEND_ORIGIN=http://localhost:5174 --env TRUSTED_ORIGINS=http://localhost:5174 --env COOKIE_SECURE=false \
    --entrypoint /bin/sh "$RUNNER_IMAGE" /run/knowledge-it-runner.sh
elif [[ "$migration_only" == 1 ]]; then
  podman run --rm --name "$RUNNER_CONTAINER" --network "$DB_NETWORK" --workdir /workspace --user 1000:70 --memory=1g --cpus=1.0 \
    --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
    "${RUNNER_MOUNTS[@]}" \
    --volume "$TEST_RUNNER_SCRIPT:/run/knowledge-it-runner.sh:ro,Z" --volume "$PREFLIGHT_SCRIPT:/workspace/scripts/knowledge-it-db-preflight.mjs:ro,Z" \
    --volume "$SECRET_DIR/bootstrap-password:/run/secrets/knowledge_it_bootstrap_password:ro,Z" \
    --volume "$SECRET_DIR/migrator-password:/run/secrets/knowledge_it_migrator_password:ro,Z" \
    --volume "$SECRET_DIR/runtime-password:/run/secrets/knowledge_it_runtime_password:ro,Z" \
    --env ZEN_KNOWLEDGE_IT_APPROVED=yes --env ZEN_SLEEP_ONLY=yes --env NODE_ENV=test --env LOG_LEVEL=silent \
    --env APP_ORIGIN=http://localhost:5174 --env FRONTEND_ORIGIN=http://localhost:5174 --env TRUSTED_ORIGINS=http://localhost:5174 --env COOKIE_SECURE=false \
    --entrypoint /bin/sh "$RUNNER_IMAGE" /run/knowledge-it-runner.sh
else
  echo 'Skipping API test suites for M16 compatibility-only isolated run.'
fi

if [[ "$migration_only" != 2 ]]; then
podman run --rm --name sathsec-zen-knowledge-it-migration-checks --network "$DB_NETWORK" --workdir /workspace --user 1000:70 --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  "${RUNNER_MOUNTS[@]}" \
  --volume "$MIGRATION_CHECKS_SCRIPT:/workspace/scripts/knowledge-it-migration-checks.mjs:ro,Z" \
  --volume "$SECRET_DIR/bootstrap-password:/run/secrets/knowledge_it_bootstrap_password:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/knowledge_it_migrator_password:ro,Z" \
  --env ZEN_KNOWLEDGE_IT_APPROVED=yes --env ZEN_KNOWLEDGE_IT_CONFIG_DIR=/workspace/.knowledge-it-configs --env NODE_ENV=test --entrypoint node "$RUNNER_IMAGE" /workspace/scripts/knowledge-it-migration-checks.mjs
fi

if [[ "$migration_only" != 1 ]]; then
  [[ "$(podman inspect --format '{{.Id}}|{{.Image}}|{{index .Config.Labels "io.sathsec.purpose"}}' "$DB_CONTAINER")" == "$test_db_id|$(podman image inspect "$DB_IMAGE" --format '{{.Id}}')|knowledge-integration-test" ]] || { echo 'Refusing M16 compatibility setup: isolated database identity changed.' >&2; exit 1; }
  [[ -z "$(podman port "$DB_CONTAINER")" ]] || { echo 'Refusing M16 compatibility setup: isolated database has a published port.' >&2; exit 1; }
  runtime_password="$(cat "$SECRET_DIR/runtime-password")"
  podman exec -i "$DB_CONTAINER" psql -U sathsec_zen_knowledge_it_admin -d "$DB_NAME" --set ON_ERROR_STOP=1 <<SQL
ALTER ROLE sathsec_zen_app LOGIN PASSWORD '$runtime_password';
GRANT CONNECT ON DATABASE "$DB_NAME" TO sathsec_zen_app;
INSERT INTO accounts(id,singleton_key,username,display_name,password_hash,created_at,updated_at)
VALUES('c01d0000-0000-4000-8000-000000000001',1,'knowledge-it-owner','Synthetic M16 compatibility owner','not-a-login-credential',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
ON CONFLICT (singleton_key) DO NOTHING;
INSERT INTO sessions(id,account_id,token_hash,csrf_token_hash,created_at,expires_at,absolute_expires_at)
SELECT 'c01d0000-0000-4000-8000-000000000003', account_row.id,
       encode(sha256(convert_to('synthetic-knowledge-m9-compat-session-token','UTF8')),'hex'),
       encode(sha256(convert_to('synthetic-knowledge-m9-compat-csrf-token','UTF8')),'hex'),
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + interval '1 day', CURRENT_TIMESTAMP + interval '7 days'
FROM accounts AS account_row WHERE account_row.username='knowledge-it-owner'
ON CONFLICT (id) DO NOTHING;
INSERT INTO sleep_entries(id,account_id,type,bedtime,wake_time,awake_minutes,quality,notes,created_at,updated_at)
SELECT 'c01d0000-0000-4000-8000-000000000046', account_row.id,'NAP',CURRENT_TIMESTAMP - interval '3 hours',CURRENT_TIMESTAMP - interval '2 hours',0,'GOOD','synthetic M16 preservation fixture',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
FROM accounts AS account_row WHERE account_row.username='knowledge-it-owner'
ON CONFLICT (id) DO NOTHING;
INSERT INTO sleep_goal_history(id,account_id,effective_date,goal_minutes,created_at)
SELECT 'c01d0000-0000-4000-8000-000000000047', account_row.id,CURRENT_DATE,480,CURRENT_TIMESTAMP
FROM accounts AS account_row WHERE account_row.username='knowledge-it-owner'
ON CONFLICT (id) DO NOTHING;
SQL
  unset runtime_password
  m9_container_id="$(podman run --detach --name "$M16_COMPAT_CONTAINER" --network "$DB_NETWORK" --network-alias sathsec-zen-knowledge-it-m16-api \
    --restart=no --memory=768m --cpus=1.0 --user 1000:70 --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
    --volume "$SECRET_DIR/runtime-password:/run/secrets/app_password:ro,Z" \
    --volume "$M16_MAINTENANCE_FILE:/run/sathsec-zen/maintenance:ro,Z" \
    --volume "$M16_STORAGE_DIR:/var/lib/sathsec-zen/knowledge:rw,Z" \
    --env NODE_ENV=production --env API_PORT=4000 --env LOG_LEVEL=silent \
    --env ZEN_MAINTENANCE_FILE=/run/sathsec-zen/maintenance \
    --env APP_ORIGIN=https://zen.sath-holdings.com --env FRONTEND_ORIGIN=https://zen.sath-holdings.com \
    --env TRUSTED_ORIGINS=https://zen.sath-holdings.com --env COOKIE_SECURE=true --env ZEN_DB_ROLE=app --env DATABASE_NAME="$DB_NAME" \
    --env KNOWLEDGE_STORAGE_DIR=/var/lib/sathsec-zen/knowledge --env KNOWLEDGE_STORAGE_QUOTA_BYTES=10000000 --env KNOWLEDGE_MAX_UPLOAD_BYTES=5242880 \
    "$M16_IMAGE")"
  [[ "$(podman inspect --format '{{.Id}}|{{.Image}}|{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$M16_COMPAT_CONTAINER" | xargs)" == "$m9_container_id|$M16_IMAGE|$DB_NETWORK" ]] || { echo 'M16 compatibility container identity verification failed.' >&2; exit 1; }
  [[ -z "$(podman port "$M16_COMPAT_CONTAINER")" ]] || { echo 'M16 compatibility container unexpectedly published a port.' >&2; exit 1; }
  podman run --rm --name "$M16_PROBE_CONTAINER" --network "$DB_NETWORK" --workdir /workspace --user 0:0 --memory=512m --cpus=1.0 \
    --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
    "${RUNNER_MOUNTS[@]}" \
    --volume "$M16_COMPAT_SCRIPT:/workspace/scripts/knowledge-m9-compat-test.mjs:ro,Z" \
    --volume "$SECRET_DIR/migrator-password:/run/secrets/knowledge_it_migrator_password:ro,Z" \
    --env ZEN_KNOWLEDGE_M9_COMPAT_APPROVED=yes --env NODE_ENV=test \
    --env ZEN_KNOWLEDGE_IT_FIXTURE_URL="postgresql://sathsec_zen_knowledge_it_migrator:$(cat "$SECRET_DIR/migrator-password")@$DB_CONTAINER:5432/$DB_NAME?schema=public" \
    --entrypoint node "$RUNNER_IMAGE" /workspace/scripts/knowledge-m9-compat-test.mjs
fi

verify_production_unchanged || { echo 'Production or unrelated infrastructure changed.' >&2; exit 1; }
echo 'Knowledge isolated PostgreSQL integration test run completed.'
