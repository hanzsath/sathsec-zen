#!/usr/bin/env bash
set -euo pipefail

ZEN_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ZEN_EXPECTED_ROOT="/var/www/sathsec/sathsec-zen"
ZEN_DB="sathsec-zen-db"
ZEN_API="sathsec-zen-api"
ZEN_NETWORK="sathsec-zen-net"
ZEN_VOLUME="sathsec-zen-pgdata"
ZEN_KNOWLEDGE_VOLUME="sathsec-zen-knowledge-data"
ZEN_KNOWLEDGE_STORAGE_DIR="/var/lib/sathsec-zen/knowledge"
ZEN_KNOWLEDGE_QUOTA_BYTES="1000000000"
ZEN_KNOWLEDGE_MAX_UPLOAD_BYTES="5242880"
ZEN_API_IMAGE="localhost/sathsec-zen-backend:dev"
ZEN_APP_SECRET="$ZEN_ROOT/infra/secrets/app-password"
ZEN_DB_UNIT="sathsec-zen-db.service"
ZEN_API_UNIT="sathsec-zen-api.service"

source "$(dirname "${BASH_SOURCE[0]}")/zen-systemd.sh"

zen_root_check() {
  [[ "$ZEN_ROOT" == "$ZEN_EXPECTED_ROOT" ]] || { echo "Unexpected project path: $ZEN_ROOT" >&2; return 1; }
  cd "$ZEN_ROOT"
}

zen_require_rootless() {
  local rootless
  rootless="$(podman info --format '{{.Host.Security.Rootless}}' 2>/dev/null)"
  [[ "$rootless" == true ]] || { echo 'SatHSec-Zen service commands require rootless Podman.' >&2; return 1; }
}

zen_require_container() {
  podman container exists "$1" || { echo "Required container is missing: $1 (no container will be created)." >&2; return 1; }
}

zen_require_network() {
  podman network exists "$ZEN_NETWORK" || { echo "Required private network is missing: $ZEN_NETWORK." >&2; return 1; }
  local internal
  internal="$(podman network inspect --format '{{.Internal}}' "$ZEN_NETWORK")"
  [[ "$internal" == true ]] || { echo 'Expected Podman network is not marked internal.' >&2; return 1; }
}

zen_require_volume() {
  podman volume exists "$ZEN_VOLUME" || { echo "Required persistent volume is missing: $ZEN_VOLUME." >&2; return 1; }
}

zen_verify_knowledge_volume() {
  podman volume exists "$ZEN_KNOWLEDGE_VOLUME" || { echo "Required private Knowledge volume is missing: $ZEN_KNOWLEDGE_VOLUME." >&2; return 1; }
  local driver purpose mountpoint owner_mode
  driver="$(podman volume inspect "$ZEN_KNOWLEDGE_VOLUME" --format '{{.Driver}}')"
  purpose="$(podman volume inspect "$ZEN_KNOWLEDGE_VOLUME" --format '{{index .Labels "io.sathsec-zen.role"}}')"
  [[ "$driver" == local && "$purpose" == knowledge-attachments ]] || { echo 'Knowledge storage volume identity or purpose label is unexpected.' >&2; return 1; }
  mountpoint="$(podman volume inspect "$ZEN_KNOWLEDGE_VOLUME" --format '{{.Mountpoint}}')"
  owner_mode="$(podman unshare stat -c '%u:%g:%a' "$mountpoint")"
  [[ "$owner_mode" == '1000:70:700' ]] || { echo "Knowledge storage ownership or permissions are unsafe (expected 1000:70 mode 700; got $owner_mode)." >&2; return 1; }
}

zen_require_db_healthy() {
  zen_require_container "$ZEN_DB"
  local status health
  status="$(podman inspect --format '{{.State.Status}}' "$ZEN_DB")"
  health="$(podman inspect --format '{{.State.Health.Status}}' "$ZEN_DB")"
  [[ "$status" == running && "$health" == healthy ]] || { echo "PostgreSQL must be healthy (state=$status health=$health)." >&2; return 1; }
}

zen_verify_db_attachment() {
  zen_require_network
  zen_require_volume
  zen_require_container "$ZEN_DB"
  local network volume_mount db_ports
  network="$(podman inspect --format '{{range $name, $value := .NetworkSettings.Networks}}{{$name}} {{end}}' "$ZEN_DB")"
  volume_mount="$(podman inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}:{{.Name}}:{{.Destination}}{{end}}{{end}}' "$ZEN_DB")"
  db_ports="$(podman inspect --format '{{json .HostConfig.PortBindings}}' "$ZEN_DB")"
  [[ " $network " == *" $ZEN_NETWORK "* ]] || { echo 'PostgreSQL is not attached to the expected private network.' >&2; return 1; }
  [[ "$volume_mount" == "volume:$ZEN_VOLUME:/var/lib/postgresql/data" ]] || { echo 'PostgreSQL is not using the expected persistent volume.' >&2; return 1; }
  [[ "$db_ports" == '{}' || "$db_ports" == 'null' ]] || { echo 'PostgreSQL unexpectedly has a published host port.' >&2; return 1; }
}

zen_db_snapshot() {
  local db_id network_id volume
  db_id="$(podman inspect --format '{{.Id}}' "$ZEN_DB")"
  network_id="$(podman network inspect --format '{{.Id}}' "$ZEN_NETWORK")"
  volume="$(podman volume inspect --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}' "$ZEN_VOLUME")"
  printf '%s\n%s\n%s\n' "$db_id" "$network_id" "$volume"
}

zen_verify_api_config() {
  zen_require_container "$ZEN_API"
  local network ports mounts storage_mounts
  network="$(podman inspect --format '{{range $name, $value := .NetworkSettings.Networks}}{{$name}} {{end}}' "$ZEN_API")"
  ports="$(podman inspect --format '{{json .HostConfig.PortBindings}}' "$ZEN_API")"
  mounts="$(podman inspect --format '{{range .Mounts}}{{.Destination}} {{end}}' "$ZEN_API")"
  [[ " $network " == *" $ZEN_NETWORK "* ]] || { echo 'API is not attached to the expected private network.' >&2; return 1; }
  [[ "$ports" == '{"4000/tcp":[{"HostIp":"127.0.0.1","HostPort":"4310"}]}' ]] || { echo 'API does not have the expected loopback-only port mapping.' >&2; return 1; }
  if [[ "${mounts// /}" != '/run/secrets/app_password' ]]; then
    zen_verify_knowledge_volume
    [[ "$(podman inspect --format '{{.Config.User}}' "$ZEN_API")" == '1000:70' ]] || { echo 'API container does not use the approved non-root runtime identity.' >&2; return 1; }
    storage_mounts="$(podman inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/sathsec-zen/knowledge"}}{{.Type}}:{{.Name}}:{{.Destination}}:{{.RW}} {{end}}{{if eq .Destination "/run/sathsec-zen/maintenance"}}{{.Type}}:{{.Source}}:{{.Destination}}:{{.RW}} {{end}}{{end}}' "$ZEN_API")"
    [[ "$storage_mounts" == "volume:$ZEN_KNOWLEDGE_VOLUME:$ZEN_KNOWLEDGE_STORAGE_DIR:true bind:$ZEN_API_MAINTENANCE_FILE:/run/sathsec-zen/maintenance:false " ]] || { echo 'API Knowledge storage or maintenance mount differs from the approved configuration.' >&2; return 1; }
    local api_environment
    api_environment="$(podman inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$ZEN_API")"
    grep -Fqx "KNOWLEDGE_STORAGE_DIR=$ZEN_KNOWLEDGE_STORAGE_DIR" <<<"$api_environment" || { echo 'API Knowledge storage path differs from the approved configuration.' >&2; return 1; }
    grep -Fqx "KNOWLEDGE_STORAGE_QUOTA_BYTES=$ZEN_KNOWLEDGE_QUOTA_BYTES" <<<"$api_environment" || { echo 'API Knowledge storage quota differs from the approved configuration.' >&2; return 1; }
    grep -Fqx "KNOWLEDGE_MAX_UPLOAD_BYTES=$ZEN_KNOWLEDGE_MAX_UPLOAD_BYTES" <<<"$api_environment" || { echo 'API Knowledge upload limit differs from the approved configuration.' >&2; return 1; }
    grep -Fqx 'ZEN_MAINTENANCE_FILE=/run/sathsec-zen/maintenance' <<<"$api_environment" || { echo 'API maintenance control path differs from the approved configuration.' >&2; return 1; }
  elif [[ "$mounts" != '/run/secrets/app_password ' ]]; then
    echo 'API credential mount set differs from the approved runtime-only configuration.' >&2; return 1
  fi
  zen_api_runtime_profile >/dev/null
}

# API containers are created with one of two reviewed, fixed environment profiles.
# Never accept arbitrary caller-provided origin or cookie settings.
zen_api_runtime_profile() {
  local env_values
  env_values="$(podman inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$ZEN_API")"
  local production=(
    'NODE_ENV=production' 'API_PORT=4000' 'LOG_LEVEL=info'
    'APP_ORIGIN=https://zen.sath-holdings.com'
    'FRONTEND_ORIGIN=https://zen.sath-holdings.com'
    'TRUSTED_ORIGINS=https://zen.sath-holdings.com' 'COOKIE_SECURE=true'
    'ZEN_DB_ROLE=app' 'DATABASE_NAME=sathsec_zen'
  )
  local development=(
    'NODE_ENV=development' 'API_PORT=4000' 'LOG_LEVEL=info'
    'APP_ORIGIN=http://localhost:5174' 'FRONTEND_ORIGIN=http://localhost:5174'
    'TRUSTED_ORIGINS=http://localhost:5174' 'COOKIE_SECURE=false'
    'ZEN_DB_ROLE=app' 'DATABASE_NAME=sathsec_zen'
  )
  local item matched
  matched=1
  for item in "${production[@]}"; do
    if ! grep -Fqx -- "$item" <<<"$env_values"; then matched=0; break; fi
  done
  if ((matched)); then printf 'production\n'; return 0; fi
  matched=1
  for item in "${development[@]}"; do
    if ! grep -Fqx -- "$item" <<<"$env_values"; then matched=0; break; fi
  done
  if ((matched)); then printf 'development\n'; return 0; fi
  echo 'API runtime environment does not match a reviewed development or production profile.' >&2
  return 1
}

zen_wait_api() {
  local attempt state health live ready
  for attempt in $(seq 1 45); do
    state="$(podman inspect --format '{{.State.Status}}' "$ZEN_API" 2>/dev/null || true)"
    health="$(podman inspect --format '{{.State.Health.Status}}' "$ZEN_API" 2>/dev/null || true)"
    if [[ "$state" == running && "$health" != healthy ]]; then
      podman healthcheck run "$ZEN_API" >/dev/null 2>&1 || true
      health="$(podman inspect --format '{{.State.Health.Status}}' "$ZEN_API" 2>/dev/null || true)"
    fi
    if [[ "$state" == running ]]; then
      live="$(curl --connect-timeout 2 --max-time 4 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/live || true)"
      ready="$(curl --connect-timeout 2 --max-time 4 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/ready || true)"
      [[ "$health" == healthy && "$live" == 200 && "$ready" == 200 ]] && return 0
    fi
    sleep 2
  done
  echo 'API did not become healthy and ready within 90 seconds.' >&2
  return 1
}

zen_run_api_image() {
  local image="$1" profile="${2:-production}"
  local runtime_env
  case "$profile" in
    production)
      runtime_env=(--env NODE_ENV=production --env API_PORT=4000 --env LOG_LEVEL=info
        --env APP_ORIGIN=https://zen.sath-holdings.com
        --env FRONTEND_ORIGIN=https://zen.sath-holdings.com
        --env TRUSTED_ORIGINS=https://zen.sath-holdings.com --env COOKIE_SECURE=true)
      ;;
    development)
      runtime_env=(--env NODE_ENV=development --env API_PORT=4000 --env LOG_LEVEL=info
        --env APP_ORIGIN=http://localhost:5174 --env FRONTEND_ORIGIN=http://localhost:5174
        --env TRUSTED_ORIGINS=http://localhost:5174 --env COOKIE_SECURE=false)
      ;;
    *) echo 'Unsupported API runtime profile.' >&2; return 64 ;;
  esac
  [[ -r "$ZEN_APP_SECRET" ]] || { echo 'Runtime app secret is unavailable.' >&2; return 1; }
  zen_verify_knowledge_volume
  [[ -f "$ZEN_API_MAINTENANCE_FILE" && ! -L "$ZEN_API_MAINTENANCE_FILE" ]] || { echo 'Maintenance control file must exist before starting the M14 API.' >&2; return 1; }
  podman run --detach --name "$ZEN_API" --requires="$ZEN_DB" \
    --label io.sathsec.project=sathsec-zen --label io.sathsec.role=api \
    --user 1000:70 --restart unless-stopped \
    --network "$ZEN_NETWORK" --network-alias backend \
    "${runtime_env[@]}" \
    --env ZEN_DB_ROLE=app --env DATABASE_NAME=sathsec_zen \
    --volume "$ZEN_APP_SECRET:/run/secrets/app_password:ro,rprivate,rbind" \
    --env KNOWLEDGE_STORAGE_DIR="$ZEN_KNOWLEDGE_STORAGE_DIR" \
    --env KNOWLEDGE_STORAGE_QUOTA_BYTES="$ZEN_KNOWLEDGE_QUOTA_BYTES" \
    --env KNOWLEDGE_MAX_UPLOAD_BYTES="$ZEN_KNOWLEDGE_MAX_UPLOAD_BYTES" \
    --env ZEN_MAINTENANCE_FILE=/run/sathsec-zen/maintenance \
    --volume "$ZEN_KNOWLEDGE_VOLUME:$ZEN_KNOWLEDGE_STORAGE_DIR:rw,rprivate,rbind" \
    --volume "$ZEN_API_MAINTENANCE_FILE:/run/sathsec-zen/maintenance:ro,rprivate,rbind" \
    --publish 127.0.0.1:4310:4000 \
    --healthcheck-command 'node /usr/local/bin/zen-healthcheck.mjs' \
    --healthcheck-interval 10s --healthcheck-timeout 3s --healthcheck-start-period 15s --healthcheck-retries 5 \
    "$image"
}
