#!/usr/bin/env bash
set -euo pipefail

ZEN_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ZEN_EXPECTED_ROOT="/var/www/sathsec/sathsec-zen"
ZEN_DB="sathsec-zen-db"
ZEN_API="sathsec-zen-api"
ZEN_NETWORK="sathsec-zen-net"
ZEN_VOLUME="sathsec-zen-pgdata"
ZEN_API_IMAGE="localhost/sathsec-zen-backend:dev"
ZEN_APP_SECRET="$ZEN_ROOT/infra/secrets/app-password"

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
  local network ports mounts
  network="$(podman inspect --format '{{range $name, $value := .NetworkSettings.Networks}}{{$name}} {{end}}' "$ZEN_API")"
  ports="$(podman inspect --format '{{json .HostConfig.PortBindings}}' "$ZEN_API")"
  mounts="$(podman inspect --format '{{range .Mounts}}{{.Destination}} {{end}}' "$ZEN_API")"
  [[ " $network " == *" $ZEN_NETWORK "* ]] || { echo 'API is not attached to the expected private network.' >&2; return 1; }
  [[ "$ports" == '{"4000/tcp":[{"HostIp":"127.0.0.1","HostPort":"4310"}]}' ]] || { echo 'API does not have the expected loopback-only port mapping.' >&2; return 1; }
  [[ "${mounts// /}" == '/run/secrets/app_password' ]] || { echo 'API must mount only the runtime app credential.' >&2; return 1; }
}

zen_wait_api() {
  local attempt health live ready
  for attempt in $(seq 1 45); do
    health="$(podman inspect --format '{{.State.Health.Status}}' "$ZEN_API" 2>/dev/null || true)"
    if [[ "$health" == healthy ]]; then
      live="$(curl --connect-timeout 2 --max-time 4 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/live || true)"
      ready="$(curl --connect-timeout 2 --max-time 4 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/ready || true)"
      [[ "$live" == 200 && "$ready" == 200 ]] && return 0
    fi
    sleep 2
  done
  echo 'API did not become healthy and ready within 90 seconds.' >&2
  return 1
}

zen_run_api_image() {
  local image="$1"
  [[ -r "$ZEN_APP_SECRET" ]] || { echo 'Runtime app secret is unavailable.' >&2; return 1; }
  podman run --detach --name "$ZEN_API" --requires="$ZEN_DB" \
    --label io.sathsec.project=sathsec-zen --label io.sathsec.role=api \
    --user 1000:70 --restart unless-stopped \
    --network "$ZEN_NETWORK" --network-alias backend \
    --env NODE_ENV=development --env API_PORT=4000 --env LOG_LEVEL=info \
    --env APP_ORIGIN=http://localhost:5174 --env FRONTEND_ORIGIN=http://localhost:5174 \
    --env TRUSTED_ORIGINS=http://localhost:5174 --env COOKIE_SECURE=false \
    --env ZEN_DB_ROLE=app --env DATABASE_NAME=sathsec_zen \
    --volume "$ZEN_APP_SECRET:/run/secrets/app_password:ro,rprivate,rbind" \
    --publish 127.0.0.1:4310:4000 \
    --healthcheck-command 'node /usr/local/bin/zen-healthcheck.mjs' \
    --healthcheck-interval 10s --healthcheck-timeout 3s --healthcheck-start-period 15s --healthcheck-retries 5 \
    "$image"
}
