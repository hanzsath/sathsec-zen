#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

if [[ "${1:-}" != --approved ]]; then
  cat <<'MESSAGE'
Dry run only: this workflow creates a temporary isolated PostgreSQL container, network, volume, test image and credentials.
The environment is approved for this run. Execute: npm run timetable:integration:test -- --approved
MESSAGE
  exit 0
fi

readonly DB_CONTAINER=sathsec-zen-timetable-it-db
readonly MIGRATION_CONTAINER=sathsec-zen-timetable-it-migrate
readonly RUNNER_CONTAINER=sathsec-zen-timetable-it-runner
readonly DB_NAME=sathsec_zen_timetable_it
readonly DB_NETWORK=sathsec-zen-timetable-it-net
readonly DB_VOLUME=sathsec-zen-timetable-it-pgdata
readonly DB_IMAGE=docker.io/library/postgres:16-alpine
readonly RUNNER_IMAGE=localhost/sathsec-zen-timetable-it-runner:temporary
readonly SECRET_DIR="$(pwd)/infra/secrets/timetable-it"
readonly INIT_SCRIPT="$(pwd)/infra/postgres/timetable-it-init/10-create-roles.sh"
readonly RUNNER_SCRIPT="$(pwd)/infra/timetable-it-runner.sh"
readonly MIGRATION_SCRIPT="$(pwd)/infra/timetable-it-migrate.sh"
readonly PREFLIGHT_SCRIPT="$(pwd)/scripts/timetable-it-db-preflight.mjs"
readonly PROJECT_LABEL=io.sathsec.project=sathsec-zen
readonly TEST_LABEL=io.sathsec.purpose=timetable-integration-test
readonly REPORT_FILE=/tmp/sathsec-zen-m54-timetable-integration.log

for resource in "$DB_CONTAINER" "$MIGRATION_CONTAINER" "$RUNNER_CONTAINER"; do
  if podman container exists "$resource"; then echo "Refusing to reuse existing integration container: $resource" >&2; exit 1; fi
done
if podman network exists "$DB_NETWORK"; then echo "Refusing to reuse existing integration network: $DB_NETWORK" >&2; exit 1; fi
if podman volume exists "$DB_VOLUME"; then echo "Refusing to reuse existing integration volume: $DB_VOLUME" >&2; exit 1; fi
[[ ! -e "$SECRET_DIR" ]] || { echo 'Refusing a pre-existing temporary credential path.' >&2; exit 1; }
podman image exists "$DB_IMAGE" || { echo 'Required local PostgreSQL 16 image is unavailable; refusing an implicit image pull.' >&2; exit 1; }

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
[[ "$MAIN_NET_BEFORE" == *'|true' ]] || { echo 'Production private network identity/configuration is unexpected.' >&2; exit 1; }
[[ -n "$MAIN_VOL_BEFORE" ]] || { echo 'Production database volume identity is unavailable.' >&2; exit 1; }
[[ "$(curl --connect-timeout 3 --max-time 8 --silent --output /dev/null --write-out '%{http_code}' https://zen.sath-holdings.com/)" == 200 ]] || { echo 'Production domain is unavailable; stopping.' >&2; exit 1; }
[[ "$(curl --connect-timeout 3 --max-time 8 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/live)" == 200 ]] || { echo 'Production API liveness failed; stopping.' >&2; exit 1; }
[[ "$(curl --connect-timeout 3 --max-time 8 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/ready)" == 200 ]] || { echo 'Production API readiness failed; stopping.' >&2; exit 1; }

test_network_id=''
test_volume_mount=''
test_db_id=''
test_image_id=''
secret_files_created=0
cleanup_enabled=0

verify_main_unchanged() {
  local db api net vol unrelated domain live ready frontend_hash
  db="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-db)"
  api="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-api)"
  net="$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')"
  vol="$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
  unrelated="$(podman ps --no-trunc --format '{{.ID}} {{.Names}} {{.Image}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" && $2 != "sathsec-zen-timetable-it-db" && $2 != "sathsec-zen-timetable-it-migrate" && $2 != "sathsec-zen-timetable-it-runner" {print}' | sort)"
  frontend_hash="$(find frontend/dist -type f -print0 | sort -z | xargs -0 sha256sum)"
  domain="$(curl --connect-timeout 3 --max-time 8 --silent --output /dev/null --write-out '%{http_code}' https://zen.sath-holdings.com/ || true)"
  live="$(curl --connect-timeout 3 --max-time 8 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/live || true)"
  ready="$(curl --connect-timeout 3 --max-time 8 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/ready || true)"
  [[ "$db" == "$MAIN_DB_BEFORE" && "$api" == "$MAIN_API_BEFORE" && "$net" == "$MAIN_NET_BEFORE" && "$vol" == "$MAIN_VOL_BEFORE" && "$unrelated" == "$UNRELATED_BEFORE" && "$frontend_hash" == "$FRONTEND_HASH_BEFORE" && "$domain" == 200 && "$live" == 200 && "$ready" == 200 ]]
}

cleanup_test_resources() {
  local current labels current_mount current_network path name
  if podman container exists "$RUNNER_CONTAINER"; then
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$RUNNER_CONTAINER")"
    [[ "$labels" == timetable-integration-test ]] || { echo 'Refusing to remove runner with unexpected label.' >&2; return 1; }
    podman rm --force "$RUNNER_CONTAINER" >/dev/null
  fi
  if podman container exists "$MIGRATION_CONTAINER"; then
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$MIGRATION_CONTAINER")"
    [[ "$labels" == timetable-integration-test ]] || { echo 'Refusing to remove migration runner with unexpected label.' >&2; return 1; }
    podman rm --force "$MIGRATION_CONTAINER" >/dev/null
  fi
  if podman container exists "$DB_CONTAINER"; then
    current="$(podman inspect --format '{{.Id}}' "$DB_CONTAINER")"
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$DB_CONTAINER")"
    current_mount="$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB_CONTAINER" | xargs)"
    current_network="$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB_CONTAINER" | xargs)"
    [[ "$current" == "$test_db_id" && "$labels" == timetable-integration-test && "$current_mount" == "$DB_VOLUME /var/lib/postgresql/data" && "$current_network" == "$DB_NETWORK" ]] || { echo 'Refusing to remove unexpected timetable test database container.' >&2; return 1; }
    podman rm --force "$DB_CONTAINER" >/dev/null
  fi
  if podman volume exists "$DB_VOLUME"; then
    current_mount="$(podman volume inspect "$DB_VOLUME" --format '{{.Mountpoint}}')"
    labels="$(podman volume inspect "$DB_VOLUME" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current_mount" == "$test_volume_mount" && "$labels" == timetable-integration-test ]] || { echo 'Refusing to remove unexpected timetable test volume.' >&2; return 1; }
    podman volume rm "$DB_VOLUME" >/dev/null
  fi
  if podman network exists "$DB_NETWORK"; then
    current="$(podman network inspect "$DB_NETWORK" --format '{{.Id}}')"
    labels="$(podman network inspect "$DB_NETWORK" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current" == "$test_network_id" && "$labels" == timetable-integration-test ]] || { echo 'Refusing to remove unexpected timetable test network.' >&2; return 1; }
    podman network rm "$DB_NETWORK" >/dev/null
  fi
  if [[ -n "$test_image_id" ]] && podman image exists "$RUNNER_IMAGE"; then
    current="$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')"
    [[ "$current" == "$test_image_id" ]] || { echo 'Refusing to remove changed timetable test image.' >&2; return 1; }
    podman rmi "$RUNNER_IMAGE" >/dev/null
  fi
  if [[ "$secret_files_created" == 1 ]]; then
    for name in admin-password bootstrap-password migrator-password runtime-password; do
      path="$SECRET_DIR/$name"
      [[ -f "$path" && ! -L "$path" && "$(stat -c '%a' "$path")" == 640 ]] || { echo "Refusing to remove unexpected temporary credential: $name" >&2; return 1; }
      rm -- "$path"
    done
    rmdir -- "$SECRET_DIR"
  fi
  rm -f -- "$FRONTEND_HASH_FILE"
  verify_main_unchanged || { echo 'Production or unrelated infrastructure changed during timetable testing.' >&2; return 1; }
}

finish() {
  local exit_code=$?
  trap - EXIT
  if [[ "$cleanup_enabled" == 1 ]]; then cleanup_test_resources || exit_code=1; fi
  exit "$exit_code"
}

node scripts/prepare-timetable-it-secrets.mjs --approved
secret_files_created=1
cleanup_enabled=1
trap finish EXIT

podman network create --internal --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$DB_NETWORK" >/dev/null
test_network_id="$(podman network inspect "$DB_NETWORK" --format '{{.Id}}')"
[[ "$(podman network inspect "$DB_NETWORK" --format '{{.Internal}}')" == true ]] || { echo 'Timetable test network is not internal.' >&2; exit 1; }
podman volume create --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$DB_VOLUME" >/dev/null
test_volume_mount="$(podman volume inspect "$DB_VOLUME" --format '{{.Mountpoint}}')"

podman build --target build --label "$PROJECT_LABEL" --label "$TEST_LABEL" --file backend/Dockerfile --tag "$RUNNER_IMAGE" .
test_image_id="$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')"

podman run --detach --name "$DB_CONTAINER" --network "$DB_NETWORK" --restart=no --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  --volume "$DB_VOLUME:/var/lib/postgresql/data:Z" \
  --volume "$INIT_SCRIPT:/docker-entrypoint-initdb.d/10-create-roles.sh:ro,Z" \
  --volume "$SECRET_DIR/admin-password:/run/secrets/timetable_it_admin_password:ro,Z" \
  --volume "$SECRET_DIR/bootstrap-password:/run/secrets/timetable_it_bootstrap_password:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/timetable_it_migrator_password:ro,Z" \
  --volume "$SECRET_DIR/runtime-password:/run/secrets/timetable_it_runtime_password:ro,Z" \
  --env POSTGRES_DB="$DB_NAME" --env POSTGRES_USER=sathsec_zen_timetable_it_admin \
  --env POSTGRES_PASSWORD_FILE=/run/secrets/timetable_it_admin_password \
  --health-cmd "pg_isready -U sathsec_zen_timetable_it_admin -d $DB_NAME" --health-interval 5s --health-timeout 3s --health-retries 12 --health-start-period 10s \
  "$DB_IMAGE" >/dev/null
test_db_id="$(podman inspect --format '{{.Id}}' "$DB_CONTAINER")"
[[ -z "$(podman port "$DB_CONTAINER")" ]] || { echo 'Timetable test PostgreSQL unexpectedly has a published port.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB_CONTAINER" | xargs)" == "$DB_NETWORK" ]] || { echo 'Timetable test PostgreSQL has an unexpected network attachment.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB_CONTAINER" | xargs)" == "$DB_VOLUME /var/lib/postgresql/data" ]] || { echo 'Timetable test PostgreSQL volume identity is unexpected.' >&2; exit 1; }

for attempt in $(seq 1 60); do
  podman exec "$DB_CONTAINER" pg_isready -U sathsec_zen_timetable_it_admin -d "$DB_NAME" >/dev/null 2>&1 && break
  sleep 2
done
podman exec "$DB_CONTAINER" pg_isready -U sathsec_zen_timetable_it_admin -d "$DB_NAME" >/dev/null 2>&1 || { echo 'Isolated timetable PostgreSQL is not accepting connections.' >&2; exit 1; }

podman run --rm --name "$MIGRATION_CONTAINER" --network "$DB_NETWORK" --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  --volume "$MIGRATION_SCRIPT:/run/timetable-it-migrate.sh:ro,Z" \
  --volume "$PREFLIGHT_SCRIPT:/run/timetable-it-db-preflight.mjs:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/timetable_it_migrator_password:ro,Z" \
  --env ZEN_TIMETABLE_IT_APPROVED=yes --env NODE_ENV=test \
  --entrypoint /bin/sh "$RUNNER_IMAGE" /run/timetable-it-migrate.sh

podman run --rm --name "$RUNNER_CONTAINER" --network "$DB_NETWORK" --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  --volume "$RUNNER_SCRIPT:/run/timetable-it-runner.sh:ro,Z" \
  --volume "$PREFLIGHT_SCRIPT:/run/timetable-it-db-preflight.mjs:ro,Z" \
  --volume "$SECRET_DIR/bootstrap-password:/run/secrets/timetable_it_bootstrap_password:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/timetable_it_migrator_password:ro,Z" \
  --volume "$SECRET_DIR/runtime-password:/run/secrets/timetable_it_runtime_password:ro,Z" \
  --env ZEN_TIMETABLE_IT_APPROVED=yes --env NODE_ENV=test --env LOG_LEVEL=silent --env TRUSTED_ORIGINS=http://localhost:5174 \
  --entrypoint /bin/sh "$RUNNER_IMAGE" /run/timetable-it-runner.sh 2>&1 | tee "$REPORT_FILE"

verify_main_unchanged || { echo 'Production or unrelated infrastructure changed during timetable testing.' >&2; exit 1; }
echo 'Timetable integration tests completed; exact temporary resources will now be removed.'
