#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

if [[ "${1:-}" != --approved ]]; then
  echo 'Dry run only. Run with --approved to provision the isolated task integration environment.'
  exit 0
fi

readonly DB_CONTAINER=sathsec-zen-tasks-it-db
readonly RUNNER_CONTAINER=sathsec-zen-tasks-it-runner
readonly DB_NAME=sathsec_zen_tasks_it
readonly DB_NETWORK=sathsec-zen-tasks-it-net
readonly DB_VOLUME=sathsec-zen-tasks-it-pgdata
readonly DB_IMAGE=docker.io/library/postgres:16-alpine
readonly RUNNER_IMAGE=localhost/sathsec-zen-tasks-it-runner:temporary
readonly SECRET_DIR="$(pwd)/infra/secrets/tasks-it"
readonly INIT_SCRIPT="$(pwd)/infra/postgres/tasks-it-init/10-create-roles.sh"
readonly RUNNER_SCRIPT="$(pwd)/infra/tasks-it-runner.sh"
readonly PREFLIGHT_SCRIPT="$(pwd)/scripts/tasks-it-db-preflight.mjs"
readonly PROJECT_LABEL=io.sathsec.project=sathsec-zen
readonly TEST_LABEL=io.sathsec.purpose=tasks-integration-test

if podman container exists "$DB_CONTAINER" || podman container exists "$RUNNER_CONTAINER"; then
  echo 'Refusing to reuse an integration container name.' >&2
  exit 1
fi
if podman network exists "$DB_NETWORK" || podman volume exists "$DB_VOLUME"; then
  echo 'Refusing to reuse an integration network or volume name.' >&2
  exit 1
fi
[[ ! -e "$SECRET_DIR" ]] || { echo 'Refusing a pre-existing temporary credential path.' >&2; exit 1; }
podman image exists "$DB_IMAGE" || { echo 'Required local PostgreSQL 16 image is unavailable; refusing an implicit image pull.' >&2; exit 1; }

readonly MAIN_DB_BEFORE="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-db)"
readonly MAIN_API_BEFORE="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-api)"
readonly MAIN_NET_BEFORE="$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')"
readonly MAIN_VOL_BEFORE="$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
readonly UNRELATED_BEFORE="$(podman ps --no-trunc --format '{{.ID}} {{.Names}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" {print}' | sort)"
[[ "$MAIN_DB_BEFORE" == *'|healthy' ]] || { echo 'Main PostgreSQL is not healthy; stopping before test provisioning.' >&2; exit 1; }
[[ "$MAIN_API_BEFORE" == *'|healthy' ]] || { echo 'Main API is not healthy; stopping before test provisioning.' >&2; exit 1; }

test_network_id=''
test_volume_name=''
test_db_id=''
test_runner_image_id=''
secret_files_created=0
cleanup_enabled=0

verify_main_unchanged() {
  local db api net vol unrelated
  db="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-db)"
  api="$(podman inspect --format '{{.Id}}|{{.Image}}|{{.State.Health.Status}}' sathsec-zen-api)"
  net="$(podman network inspect sathsec-zen-net --format '{{.Id}}|{{.Internal}}')"
  vol="$(podman volume inspect sathsec-zen-pgdata --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
  unrelated="$(podman ps --no-trunc --format '{{.ID}} {{.Names}}' | awk '$2 != "sathsec-zen-db" && $2 != "sathsec-zen-api" && $2 != "sathsec-zen-tasks-it-db" && $2 != "sathsec-zen-tasks-it-runner" {print}' | sort)"
  [[ "$db" == "$MAIN_DB_BEFORE" && "$api" == "$MAIN_API_BEFORE" && "$net" == "$MAIN_NET_BEFORE" && "$vol" == "$MAIN_VOL_BEFORE" && "$unrelated" == "$UNRELATED_BEFORE" ]]
}

cleanup_test_resources() {
  local current labels path name
  if podman container exists "$RUNNER_CONTAINER"; then
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$RUNNER_CONTAINER")"
    [[ "$labels" == tasks-integration-test ]] || { echo 'Refusing to remove runner with unexpected label.' >&2; return 1; }
    podman rm --force "$RUNNER_CONTAINER" >/dev/null
  fi
  if podman container exists "$DB_CONTAINER"; then
    current="$(podman inspect --format '{{.Id}}' "$DB_CONTAINER")"
    [[ -z "$test_db_id" || "$current" == "$test_db_id" ]] || { echo 'Refusing to remove unexpected task test DB container.' >&2; return 1; }
    labels="$(podman inspect --format '{{index .Config.Labels "io.sathsec.purpose"}}' "$DB_CONTAINER")"
    [[ "$labels" == tasks-integration-test ]] || { echo 'Refusing to remove DB container with unexpected label.' >&2; return 1; }
    podman rm --force "$DB_CONTAINER" >/dev/null
  fi
  if podman volume exists "$DB_VOLUME"; then
    current="$(podman volume inspect "$DB_VOLUME" --format '{{.Name}}')"
    labels="$(podman volume inspect "$DB_VOLUME" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current" == "$test_volume_name" && "$labels" == tasks-integration-test ]] || { echo 'Refusing to remove unexpected task test volume.' >&2; return 1; }
    podman volume rm "$DB_VOLUME" >/dev/null
  fi
  if podman network exists "$DB_NETWORK"; then
    current="$(podman network inspect "$DB_NETWORK" --format '{{.Id}}')"
    labels="$(podman network inspect "$DB_NETWORK" --format '{{index .Labels "io.sathsec.purpose"}}')"
    [[ "$current" == "$test_network_id" && "$labels" == tasks-integration-test ]] || { echo 'Refusing to remove unexpected task test network.' >&2; return 1; }
    podman network rm "$DB_NETWORK" >/dev/null
  fi
  if [[ -n "$test_runner_image_id" ]] && podman image exists "$RUNNER_IMAGE"; then
    current="$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')"
    [[ "$current" == "$test_runner_image_id" ]] || { echo 'Refusing to remove a changed runner image.' >&2; return 1; }
    podman rmi "$RUNNER_IMAGE" >/dev/null
  fi
  if [[ "$secret_files_created" == 1 ]]; then
    for name in admin-password app-password migrator-password; do
      path="$SECRET_DIR/$name"
      [[ -f "$path" && ! -L "$path" ]] || { echo "Refusing to remove unexpected credential path: $path" >&2; return 1; }
      rm -- "$path"
    done
    rmdir -- "$SECRET_DIR"
  fi
  verify_main_unchanged || { echo 'Main or unrelated infrastructure identity changed during task testing.' >&2; return 1; }
}

finish() {
  local exit_code=$?
  trap - EXIT
  if [[ "$cleanup_enabled" == 1 ]]; then cleanup_test_resources || exit_code=1; fi
  exit "$exit_code"
}

node scripts/prepare-tasks-it-secrets.mjs --approved
secret_files_created=1
cleanup_enabled=1
trap finish EXIT

podman network create --internal --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$DB_NETWORK" >/dev/null
test_network_id="$(podman network inspect "$DB_NETWORK" --format '{{.Id}}')"
[[ "$(podman network inspect "$DB_NETWORK" --format '{{.Internal}}')" == true ]] || { echo 'Task test network is not internal.' >&2; exit 1; }
podman volume create --label "$PROJECT_LABEL" --label "$TEST_LABEL" "$DB_VOLUME" >/dev/null
test_volume_name="$(podman volume inspect "$DB_VOLUME" --format '{{.Name}}')"

podman build --target build --label "$PROJECT_LABEL" --label "$TEST_LABEL" --file backend/Dockerfile --tag "$RUNNER_IMAGE" .
test_runner_image_id="$(podman image inspect "$RUNNER_IMAGE" --format '{{.Id}}')"

podman run --detach --name "$DB_CONTAINER" --network "$DB_NETWORK" --restart=no --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  --volume "$DB_VOLUME:/var/lib/postgresql/data:Z" \
  --volume "$INIT_SCRIPT:/docker-entrypoint-initdb.d/10-create-roles.sh:ro,Z" \
  --volume "$SECRET_DIR/admin-password:/run/secrets/tasks_it_admin_password:ro,Z" \
  --volume "$SECRET_DIR/app-password:/run/secrets/tasks_it_app_password:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/tasks_it_migrator_password:ro,Z" \
  --env POSTGRES_DB="$DB_NAME" --env POSTGRES_USER=sathsec_zen_tasks_it_admin \
  --env POSTGRES_PASSWORD_FILE=/run/secrets/tasks_it_admin_password \
  --env ZEN_TASKS_IT_APP_PASSWORD_FILE=/run/secrets/tasks_it_app_password \
  --env ZEN_TASKS_IT_MIGRATOR_PASSWORD_FILE=/run/secrets/tasks_it_migrator_password \
  --health-cmd "pg_isready -U sathsec_zen_tasks_it_admin -d $DB_NAME" --health-interval=5s --health-timeout=3s --health-retries=12 --health-start-period=10s \
  "$DB_IMAGE" >/dev/null
test_db_id="$(podman inspect --format '{{.Id}}' "$DB_CONTAINER")"
[[ -z "$(podman port "$DB_CONTAINER")" ]] || { echo 'Task test PostgreSQL unexpectedly has a published port.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}} {{end}}' "$DB_CONTAINER" | xargs)" == "$DB_NETWORK" ]] || { echo 'Task test PostgreSQL has an unexpected network attachment.' >&2; exit 1; }
[[ "$(podman inspect --format '{{range .Mounts}}{{if .Name}}{{.Name}} {{.Destination}}{{end}}{{end}}' "$DB_CONTAINER")" == "$DB_VOLUME /var/lib/postgresql/data" ]] || { echo 'Task test PostgreSQL volume identity is unexpected.' >&2; exit 1; }

for attempt in $(seq 1 60); do
  podman exec "$DB_CONTAINER" pg_isready -U sathsec_zen_tasks_it_admin -d "$DB_NAME" >/dev/null 2>&1 && break
  sleep 2
done
podman exec "$DB_CONTAINER" pg_isready -U sathsec_zen_tasks_it_admin -d "$DB_NAME" >/dev/null 2>&1 || { echo 'Isolated task PostgreSQL is not accepting connections.' >&2; exit 1; }

podman run --rm --name "$RUNNER_CONTAINER" --network "$DB_NETWORK" --memory=1g --cpus=1.0 \
  --label "$PROJECT_LABEL" --label "$TEST_LABEL" \
  --volume "$RUNNER_SCRIPT:/run/tasks-it-runner.sh:ro,Z" \
  --volume "$PREFLIGHT_SCRIPT:/run/tasks-it-db-preflight.mjs:ro,Z" \
  --volume "$SECRET_DIR/app-password:/run/secrets/tasks_it_app_password:ro,Z" \
  --volume "$SECRET_DIR/migrator-password:/run/secrets/tasks_it_migrator_password:ro,Z" \
  --env ZEN_TASKS_IT_APPROVED=yes --env NODE_ENV=test --env LOG_LEVEL=silent --env TRUSTED_ORIGINS=http://localhost:5174 \
  --entrypoint /bin/sh "$RUNNER_IMAGE" /run/tasks-it-runner.sh

verify_main_unchanged || { echo 'Main or unrelated infrastructure changed while running the isolated task suite.' >&2; exit 1; }
echo 'Task integration tests completed; temporary resources will now be removed by exact identity.'
