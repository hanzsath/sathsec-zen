#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

if [[ "${1:-}" != --approved ]]; then
  cat <<'MESSAGE'
Dry run only: this workflow creates a temporary isolated PostgreSQL container, network, volume, test image and credentials.
The environment is approved for this run. Execute: npm run reminders:integration:test -- --approved
MESSAGE
  exit 0
fi

readonly DB_CONTAINER=sathsec-zen-reminders-it-db
readonly MIGRATION_CONTAINER=sathsec-zen-reminders-it-migrate
readonly RUNNER_CONTAINER=sathsec-zen-reminders-it-runner
readonly M10_CONTAINER=sathsec-zen-reminders-it-m10-api
readonly DB_NAME=sathsec_zen_reminders_it
readonly DB_NETWORK=sathsec-zen-reminders-it-net
readonly DB_VOLUME=sathsec-zen-reminders-it-pgdata
readonly KNOWLEDGE_VOLUME=sathsec-zen-reminders-it-knowledge
readonly DB_IMAGE=docker.io/library/postgres:16-alpine
readonly RUNNER_IMAGE=localhost/sathsec-zen-reminders-it-runner:temporary
readonly M10_IMAGE=6b41dc6c5bbfe6eef3516f9c658d6555b0dc32c27314043915177fc02e122503
readonly SECRET_DIR="$(pwd)/infra/secrets/reminders-it"
readonly INIT_SCRIPT="$(pwd)/infra/postgres/reminders-it-init/10-create-roles.sh"
readonly RUNNER_SCRIPT="$(pwd)/infra/reminders-it-runner.sh"
readonly MIGRATION_SCRIPT="$(pwd)/infra/reminders-it-migrate.sh"
readonly PREFLIGHT_SCRIPT="$(pwd)/scripts/reminders-it-db-preflight.mjs"
readonly PROJECT_LABEL=io.sathsec.project=sathsec-zen
readonly TEST_LABEL=io.sathsec.purpose=reminders-integration-test
readonly REPORT_FILE=/tmp/sathsec-zen-m54-reminders-integration.log
readonly M10_ENV_FILE="$SECRET_DIR/m10-api.env"

probe_http() {
  local url="$1" code=000 attempt
  for attempt in 1 2 3; do
    code="$(curl --connect-timeout 3 --max-time 8 --silent --output /dev/null --write-out '%{http_code}' "$url" || true)"
    [[ "$code" == 200 ]] && { printf '%s' "$code"; return 0; }
    sleep 2
  done
  printf '%s' "$code"
  return 1
}

for resource in "$DB_CONTAINER" "$MIGRATION_CONTAINER" "$RUNNER_CONTAINER" "$M10_CONTAINER"; do
  if podman container exists "$resource"; then echo "Refusing to reuse existing integration container: $resource" >&2; exit 1; fi
done
if podman network exists "$DB_NETWORK"; then echo "Refusing to reuse existing integration network: $DB_NETWORK" >&2; exit 1; fi
if podman volume exists "$DB_VOLUME"; then echo "Refusing to reuse existing integration volume: $DB_VOLUME" >&2; exit 1; fi
if podman volume exists "$KNOWLEDGE_VOLUME"; then echo "Refusing to reuse existing isolated Knowledge volume: $KNOWLEDGE_VOLUME" >&2; exit 1; fi
[[ ! -e "$SECRET_DIR" ]] || { echo 'Refusing a pre-existing temporary credential path.' >&2; exit 1; }
podman image exists "$DB_IMAGE" || { echo 'Required local PostgreSQL 16 image is unavailable; refusing an implicit image pull.' >&2; exit 1; }
podman image exists "$M10_IMAGE" || { echo 'The exact deployed M10 rollback image is unavailable locally.' >&2; exit 1; }
[[ "$(podman image inspect "$M10_IMAGE" --format '{{.Id}}')" == "$M10_IMAGE" ]] || { echo 'The local M10 rollback image identity does not match the approved immutable image.' >&2; exit 1; }

readonly MAIN_DB_BEFORE="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-db)"
readonly MAIN_API_BEFORE="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-api)"
readonly MAIN_NET_BEFORE="$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')"
readonly MAIN_VOL_BEFORE="$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
readonly UNRELATED_BEFORE="$(podman ps --no-trunc --format '{{.ID}} {{.Names}} {{.Image}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" {print}' | sort)"
readonly FRONTEND_HASH_BEFORE="$(find frontend/dist -type f -print0 | sort -z | xargs -0 sha256sum)"
readonly FRONTEND_HASH_FILE="$(mktemp /tmp/zen-m54-frontend-checksums.XXXXXX)"
printf '%s\n' "$FRONTEND_HASH_BEFORE" > "$FRONTEND_HASH_FILE"

[[ "$MAIN_DB_BEFORE" == *'|healthy' ]] || { echo 'Production PostgreSQL is not healthy; stopping.' >&2; exit 1; }
[[ "$MAIN_API_BEFORE" == *'|healthy' ]] || { echo 'Production API is not healthy; stopping.' >&2; exit 1; }
[[ "$MAIN_DB_BEFORE" == 'a1fa597d321ffc17507ff9d10c5ad9dd82fcb4172d424e331ee44bb2178a0f1d|de3a4eab8fdfa507ea92aac488b916b08089e515db49b055fe71dfa271ba3a28|healthy' ]] || { echo 'Production PostgreSQL identity differs from the verified M10 baseline.' >&2; exit 1; }
[[ "$MAIN_API_BEFORE" == '06696f3e47a6549eaf4d6cc818048c9917a51c704575bbb72469738c6560f427|6b41dc6c5bbfe6eef3516f9c658d6555b0dc32c27314043915177fc02e122503|healthy' ]] || { echo 'Production API identity differs from the verified M10 baseline.' >&2; exit 1; }
[[ "$MAIN_NET_BEFORE" == *'|true' ]] || { echo 'Production private network identity/configuration is unexpected.' >&2; exit 1; }
[[ -n "$MAIN_VOL_BEFORE" ]] || { echo 'Production database volume identity is unavailable.' >&2; exit 1; }
[[ "$(sha256sum frontend/dist/index.html | cut -d ' ' -f1)" == 05828ac374351047b675f26db08d532ff659cea2c545162c5721f53ae09a26f6 ]] || { echo 'Production frontend checksum differs from the verified M10 baseline.' >&2; exit 1; }
[[ "$(probe_http https://zen.sath-holdings.com/)" == 200 ]] || { echo 'Production domain is unavailable; stopping.' >&2; exit 1; }
[[ "$(probe_http http://127.0.0.1:4310/api/v1/health/live)" == 200 ]] || { echo 'Production API liveness failed; stopping.' >&2; exit 1; }
[[ "$(probe_http http://127.0.0.1:4310/api/v1/health/ready)" == 200 ]] || { echo 'Production API readiness failed; stopping.' >&2; exit 1; }

test_network_id=''
test_volume_mount=''
knowledge_volume_mount=''
test_db_id=''
test_image_id=''
test_m10_id=''
secret_files_created=0
m10_env_created=0
cleanup_enabled=0

verify_main_unchanged() {
  local db api net vol unrelated domain live ready frontend_hash
  db="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-db)"
  api="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-api)"
  net="$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')"
  vol="$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
  unrelated="$(podman ps --no-trunc --format '{{.ID}} {{.Names}} {{.Image}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" && $2 != "sathsec-zen-reminders-it-db" && $2 != "sathsec-zen-reminders-it-migrate" && $2 != "sathsec-zen-reminders-it-runner" && $2 != "sathsec-zen-reminders-it-m10-api" {print}' | sort)"
  frontend_hash="$(find frontend/dist -type f -print0 | sort -z | xargs -0 sha256sum)"
  domain="$(probe_http https://zen.sath-holdings.com/ || true)"
  live="$(probe_http http://127.0.0.1:4310/api/v1/health/live || true)"
  ready="$(probe_http http://127.0.0.1:4310/api/v1/health/ready || true)"
  [[ "$db" == "$MAIN_DB_BEFORE" ]] || echo 'Production PostgreSQL identity/state snapshot differs.' >&2
  [[ "$api" == "$MAIN_API_BEFORE" ]] || echo 'Production API identity/state snapshot differs.' >&2
  [[ "$net" == "$MAIN_NET_BEFORE" ]] || echo 'Production private-network snapshot differs.' >&2
  [[ "$vol" == "$MAIN_VOL_BEFORE" ]] || echo 'Production volume snapshot differs.' >&2
  [[ "$unrelated" == "$UNRELATED_BEFORE" ]] || echo 'Unrelated running-container snapshot differs.' >&2
  [[ "$frontend_hash" == "$FRONTEND_HASH_BEFORE" ]] || echo 'Production frontend file checksums differ.' >&2
  [[ "$domain" == 200 && "$live" == 200 && "$ready" == 200 ]] || echo 'Production public or direct readiness probe failed.' >&2
  [[ "$db" == "$MAIN_DB_BEFORE" && "$api" == "$MAIN_API_BEFORE" && "$net" == "$MAIN_NET_BEFORE" && "$vol" == "$MAIN_VOL_BEFORE" && "$unrelated" == "$UNRELATED_BEFORE" && "$frontend_hash" == "$FRONTEND_HASH_BEFORE" && "$domain" == 200 && "$live" == 200 && "$ready" == 200 ]]
}

cleanup_test_resources() {
  local current labels current_mount current_network path name
  if podman container exists "$M10_CONTAINER"; then
    current="$(podman inspect --format '{{.Id}}|{{.Image}}' "$M10_CONTAINER")"
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$M10_CONTAINER")"
    current_network="$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$M10_CONTAINER" | xargs)"
    [[ "$current" == "$test_m10_id|$M10_IMAGE" && "$labels" == reminders-integration-test && "$current_network" == "$DB_NETWORK" ]] || { echo 'Refusing to remove unexpected isolated M10 rollback API container.' >&2; return 1; }
    podman rm --force "$M10_CONTAINER" >/dev/null
  fi
  if podman container exists "$RUNNER_CONTAINER"; then
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$RUNNER_CONTAINER")"
    [[ "$labels" == reminders-integration-test ]] || { echo 'Refusing to remove runner with unexpected label.' >&2; return 1; }
    podman rm --force "$RUNNER_CONTAINER" >/dev/null
  fi
  if podman container exists "$MIGRATION_CONTAINER"; then
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$MIGRATION_CONTAINER")"
    [[ "$labels" == reminders-integration-test ]] || { echo 'Refusing to remove migration runner with unexpected label.' >&2; return 1; }
    podman rm --force "$MIGRATION_CONTAINER" >/dev/null
  fi
  if podman container exists "$DB_CONTAINER"; then
    current="$(podman inspect --format '{{.Id}}' "$DB_CONTAINER")"
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$DB_CONTAINER")"
    current_mount="$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB_CONTAINER" | xargs)"
    current_network="$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB_CONTAINER" | xargs)"
    [[ "$current" == "$test_db_id" && "$labels" == reminders-integration-test && "$current_mount" == "$DB_VOLUME /var/lib/postgresql/data" && "$current_network" == "$DB_NETWORK" ]] || { echo 'Refusing to remove unexpected reminders test database container.' >&2; return 1; }
    podman rm --force "$DB_CONTAINER" >/dev/null
  fi
  if podman volume exists "$DB_VOLUME"; then
    current_mount="$(podman volume inspect "$DB_VOLUME" --format '{{.Mountpoint}}')"
    labels="$(podman volume inspect "$DB_VOLUME" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current_mount" == "$test_volume_mount" && "$labels" == reminders-integration-test ]] || { echo 'Refusing to remove unexpected reminders test volume.' >&2; return 1; }
    podman volume rm "$DB_VOLUME" >/dev/null
  fi
  if podman volume exists "$KNOWLEDGE_VOLUME"; then
    current_mount="$(podman volume inspect "$KNOWLEDGE_VOLUME" --format '{{.Mountpoint}}')"
    labels="$(podman volume inspect "$KNOWLEDGE_VOLUME" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current_mount" == "$knowledge_volume_mount" && "$labels" == reminders-integration-test ]] || { echo 'Refusing to remove unexpected isolated Knowledge storage volume.' >&2; return 1; }
    podman volume rm "$KNOWLEDGE_VOLUME" >/dev/null
  fi
  if podman network exists "$DB_NETWORK"; then
    current="$(podman network inspect "$DB_NETWORK" --format '{{.Id}}')"
    labels="$(podman network inspect "$DB_NETWORK" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current" == "$test_network_id" && "$labels" == reminders-integration-test ]] || { echo 'Refusing to remove unexpected reminders test network.' >&2; return 1; }
    podman network rm "$DB_NETWORK" >/dev/null
  fi
  if [[ -n "$test_image_id" ]] && podman image exists "$RUNNER_IMAGE"; then
    current="$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')"
    [[ "$current" == "$test_image_id" ]] || { echo 'Refusing to remove changed reminders test image.' >&2; return 1; }
    podman rmi "$RUNNER_IMAGE" >/dev/null
  fi
  if [[ "$secret_files_created" == 1 ]]; then
    for name in admin-password bootstrap-password migrator-password runtime-password app-password app-runtime-password; do
      path="$SECRET_DIR/$name"
      [[ -f "$path" && ! -L "$path" && "$(stat -c '%a' "$path")" == 640 ]] || { echo "Refusing to remove unexpected temporary credential: $name" >&2; return 1; }
      local expected_group=70
      [[ "$name" != app-runtime-password ]] || expected_group=1000
      [[ "$(podman unshare stat -c '%g' "$path")" == "$expected_group" ]] || { echo "Refusing to remove temporary credential with unexpected group: $name" >&2; return 1; }
      rm -- "$path"
    done
    if [[ "$m10_env_created" == 1 ]]; then
      [[ -f "$M10_ENV_FILE" && ! -L "$M10_ENV_FILE" && "$(stat -c '%a' "$M10_ENV_FILE")" == 600 ]] || { echo 'Refusing to remove an unexpected M10 isolated runtime environment file.' >&2; return 1; }
      rm -- "$M10_ENV_FILE"
    fi
    rmdir -- "$SECRET_DIR"
  fi
  rm -f -- "$FRONTEND_HASH_FILE"
  verify_main_unchanged || { echo 'Production or unrelated infrastructure changed during reminders testing.' >&2; return 1; }
}

finish() {
  local exit_code=$?
  trap - EXIT
  if [[ "$exit_code" != 0 ]] && podman container exists "$M10_CONTAINER"; then
    echo 'Isolated M10 rollback API diagnostic (container state and bounded startup logs only):' >&2
    podman inspect --format 'state={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} network={{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$M10_CONTAINER" >&2 || true
    podman logs --tail 60 "$M10_CONTAINER" >&2 || true
  fi
  if [[ "$exit_code" != 0 ]] && podman container exists "$DB_CONTAINER"; then
    echo 'Isolated PostgreSQL diagnostic (bounded server log only):' >&2
    podman logs --tail 25 "$DB_CONTAINER" >&2 || true
  fi
  if [[ "$cleanup_enabled" == 1 ]]; then cleanup_test_resources || exit_code=1; fi
  exit "$exit_code"
}

node scripts/prepare-reminders-it-secrets.mjs --approved
secret_files_created=1
cleanup_enabled=1
trap finish EXIT

podman network create --internal --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$DB_NETWORK" >/dev/null
test_network_id="$(podman network inspect "$DB_NETWORK" --format '{{.Id}}')"
[[ "$(podman network inspect "$DB_NETWORK" --format '{{.Internal}}')" == true ]] || { echo 'Reminders test network is not internal.' >&2; exit 1; }
podman volume create --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$DB_VOLUME" >/dev/null
test_volume_mount="$(podman volume inspect "$DB_VOLUME" --format '{{.Mountpoint}}')"
podman volume create --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$KNOWLEDGE_VOLUME" >/dev/null
knowledge_volume_mount="$(podman volume inspect "$KNOWLEDGE_VOLUME" --format '{{.Mountpoint}}')"
podman unshare chown 1000:1000 "$knowledge_volume_mount"
podman unshare chmod 0700 "$knowledge_volume_mount"

podman build --target build --label "$PROJECT_LABEL" --label "$TEST_LABEL" --file backend/Dockerfile --tag "$RUNNER_IMAGE" .
test_image_id="$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')"

podman run --detach --name "$DB_CONTAINER" --network "$DB_NETWORK" --restart=no --memory=1g --cpus=1.0 \
  --network-alias sathsec-zen-db \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  --volume "$DB_VOLUME:/var/lib/postgresql/data:Z" \
  --volume "$INIT_SCRIPT:/docker-entrypoint-initdb.d/10-create-roles.sh:ro,Z" \
  --volume "$SECRET_DIR/admin-password:/run/secrets/reminders_it_admin_password:ro,Z" \
  --volume "$SECRET_DIR/bootstrap-password:/run/secrets/reminders_it_bootstrap_password:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/reminders_it_migrator_password:ro,Z" \
  --volume "$SECRET_DIR/runtime-password:/run/secrets/reminders_it_runtime_password:ro,Z" \
  --volume "$SECRET_DIR/app-password:/run/secrets/reminders_it_app_password:ro,Z" \
  --env POSTGRES_DB="$DB_NAME" --env POSTGRES_USER=sathsec_zen_reminders_it_admin \
  --env POSTGRES_PASSWORD_FILE=/run/secrets/reminders_it_admin_password \
  --health-cmd "pg_isready -U sathsec_zen_reminders_it_admin -d $DB_NAME" --health-interval 5s --health-timeout 3s --health-retries 12 --health-start-period 10s \
  "$DB_IMAGE" >/dev/null
test_db_id="$(podman inspect --format '{{.Id}}' "$DB_CONTAINER")"
[[ -z "$(podman port "$DB_CONTAINER")" ]] || { echo 'Reminders test PostgreSQL unexpectedly has a published port.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB_CONTAINER" | xargs)" == "$DB_NETWORK" ]] || { echo 'Reminders test PostgreSQL has an unexpected network attachment.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB_CONTAINER" | xargs)" == "$DB_VOLUME /var/lib/postgresql/data" ]] || { echo 'Reminders test PostgreSQL volume identity is unexpected.' >&2; exit 1; }

for attempt in $(seq 1 60); do
  podman exec "$DB_CONTAINER" pg_isready -U sathsec_zen_reminders_it_admin -d "$DB_NAME" >/dev/null 2>&1 && break
  sleep 2
done
podman exec "$DB_CONTAINER" pg_isready -U sathsec_zen_reminders_it_admin -d "$DB_NAME" >/dev/null 2>&1 || { echo 'Isolated reminders PostgreSQL is not accepting connections.' >&2; exit 1; }

podman run --rm --name "$MIGRATION_CONTAINER" --network "$DB_NETWORK" --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  --volume "$MIGRATION_SCRIPT:/run/reminders-it-migrate.sh:ro,Z" \
  --volume "$PREFLIGHT_SCRIPT:/run/reminders-it-db-preflight.mjs:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/reminders_it_migrator_password:ro,Z" \
  --env ZEN_REMINDERS_IT_APPROVED=yes --env NODE_ENV=test \
  --entrypoint /bin/sh "$RUNNER_IMAGE" /run/reminders-it-migrate.sh

( umask 077; printf 'NODE_ENV=test\nLOG_LEVEL=warn\nAPI_PORT=4000\nAPP_ORIGIN=http://localhost:5174\nFRONTEND_ORIGIN=http://localhost:5174\nTRUSTED_ORIGINS=http://localhost:5174\nCOOKIE_SECURE=false\nKNOWLEDGE_STORAGE_DIR=/var/lib/sathsec-zen/knowledge\nZEN_DB_ROLE=app\nDATABASE_NAME=sathsec_zen_reminders_it\n' > "$M10_ENV_FILE" )
chmod 600 "$M10_ENV_FILE"
m10_env_created=1
podman run --detach --name "$M10_CONTAINER" --network "$DB_NETWORK" --restart=no --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" --env-file "$M10_ENV_FILE" \
  --volume "$KNOWLEDGE_VOLUME:/var/lib/sathsec-zen/knowledge:Z" \
  --volume "$SECRET_DIR/app-runtime-password:/run/secrets/app_password:ro,Z" \
  "$M10_IMAGE" >/dev/null
test_m10_id="$(podman inspect --format '{{.Id}}' "$M10_CONTAINER")"
[[ -z "$(podman port "$M10_CONTAINER")" ]] || { echo 'Isolated M10 rollback API unexpectedly has a published port.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$M10_CONTAINER" | xargs)" == "$DB_NETWORK" ]] || { echo 'Isolated M10 rollback API has an unexpected network attachment.' >&2; exit 1; }
podman exec "$M10_CONTAINER" /usr/local/bin/zen-entrypoint node --input-type=module -e 'import { PrismaClient } from "@prisma/client"; import { PrismaPg } from "@prisma/adapter-pg"; const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) }); try { await client.$queryRaw`SELECT 1`; console.log("Exact M10 Prisma application-role database connectivity verified."); } catch (error) { console.error("Exact M10 Prisma application-role database connectivity failed:", error.code ?? error.name, String(error.message).replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")); process.exitCode = 1; } finally { await client.$disconnect().catch(() => undefined); }'

podman run --rm --name "$RUNNER_CONTAINER" --network "$DB_NETWORK" --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  --volume "$RUNNER_SCRIPT:/run/reminders-it-runner.sh:ro,Z" \
  --volume "$PREFLIGHT_SCRIPT:/run/reminders-it-db-preflight.mjs:ro,Z" \
  --volume "$SECRET_DIR/bootstrap-password:/run/secrets/reminders_it_bootstrap_password:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/reminders_it_migrator_password:ro,Z" \
  --volume "$SECRET_DIR/runtime-password:/run/secrets/reminders_it_runtime_password:ro,Z" \
  --env ZEN_REMINDERS_IT_APPROVED=yes --env NODE_ENV=test --env LOG_LEVEL=silent --env TRUSTED_ORIGINS=http://localhost:5174 \
  --env ZEN_REMINDERS_M10_COMPAT_URL=http://sathsec-zen-reminders-it-m10-api:4000/api/v1 \
  --entrypoint /bin/sh "$RUNNER_IMAGE" /run/reminders-it-runner.sh 2>&1 | tee "$REPORT_FILE"

verify_main_unchanged || { echo 'Production or unrelated infrastructure changed during reminders testing.' >&2; exit 1; }
echo 'Reminders integration tests completed; exact temporary resources will now be removed.'
