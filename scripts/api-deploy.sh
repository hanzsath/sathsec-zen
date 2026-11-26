#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

mode=dry-run
image="$ZEN_API_IMAGE"
profile=production
while (($#)); do
  case "$1" in
    --dry-run) mode=dry-run ;;
    --apply) mode=apply ;;
    --profile) shift; profile="${1:-}"; [[ "$profile" == production || "$profile" == development ]] || { echo '--profile must be production or development.' >&2; exit 64; } ;;
    --image) shift; image="${1:-}"; [[ -n "$image" ]] || { echo '--image requires a local image tag.' >&2; exit 64; } ;;
    *) echo 'Usage: npm run api:deploy -- [--dry-run|--apply] [--profile production|development] [--image IMAGE]' >&2; exit 64 ;;
  esac
  shift
done

zen_verify_db_attachment
zen_require_db_healthy
zen_verify_api_config
[[ -r "$ZEN_APP_SECRET" ]] || { echo 'Runtime app secret is unavailable.' >&2; exit 1; }
podman image exists "$image" || { echo "API image is not available locally: $image" >&2; exit 1; }
db_before="$(zen_db_snapshot)"
old_image="$(podman inspect --format '{{.Image}}' "$ZEN_API")"
old_profile="$(zen_api_runtime_profile)"
new_image="$(podman image inspect --format '{{.Id}}' "$image")"
api_port_before="$(podman inspect --format '{{json .HostConfig.PortBindings}}' "$ZEN_API")"
api_mounts_before="$(podman inspect --format '{{range .Mounts}}{{.Destination}} {{end}}' "$ZEN_API")"
expected_mounts='/run/secrets/app_password '
[[ "$api_mounts_before" == "$expected_mounts" ]] || { echo 'API credential mount set differs from the approved runtime-only configuration.' >&2; exit 1; }
[[ "$api_port_before" == '{"4000/tcp":[{"HostIp":"127.0.0.1","HostPort":"4310"}]}' ]] || { echo 'API loopback port binding differs from the approved configuration.' >&2; exit 1; }

printf 'mode=%s\napi=%s\nold_image=%s\nold_runtime_profile=%s\nnew_image=%s\nnew_runtime_profile=%s\ndatabase_snapshot=\n%s\n' "$mode" "$ZEN_API" "$old_image" "$old_profile" "$new_image" "$profile" "$db_before"
echo 'Planned operation targets only sathsec-zen-api; it does not apply migrations or restore the database.'
if [[ "$mode" == dry-run ]]; then
  echo 'Dry run complete. Use --apply only after separate approval.'
  exit 0
fi

stamp="$(date -u +%Y%m%dT%H%M%S%N)"
rollback_tag="localhost/sathsec-zen-backend:rollback-$stamp"
podman tag "$old_image" "$rollback_tag"
echo "Previous API image retained as $rollback_tag"

podman stop --time 10 "$ZEN_API" >/dev/null
podman rm "$ZEN_API" >/dev/null
if ! zen_run_api_image "$image" "$profile" >/dev/null || ! zen_wait_api; then
  echo 'New API failed liveness/readiness; restoring the previous API image only.' >&2
  if podman container exists "$ZEN_API"; then
    podman stop --time 10 "$ZEN_API" >/dev/null 2>&1 || true
    podman rm "$ZEN_API" >/dev/null 2>&1 || true
  fi
  if ! zen_run_api_image "$rollback_tag" "$old_profile" >/dev/null || ! zen_wait_api; then
    echo 'API rollback did not become healthy; manual review is required. Database was not intentionally modified.' >&2
    exit 1
  fi
  if [[ "$(zen_db_snapshot)" != "$db_before" ]]; then
    podman stop --time 10 "$ZEN_API" >/dev/null 2>&1 || true
    echo 'Database/network/volume identity changed unexpectedly; API was stopped after rollback.' >&2
    exit 1
  fi
  echo 'Previous API image restored and healthy.' >&2
  exit 1
fi

db_after="$(zen_db_snapshot)"
if [[ "$db_after" != "$db_before" ]]; then
  podman stop --time 10 "$ZEN_API" >/dev/null 2>&1 || true
  echo 'PostgreSQL container, network or volume identity changed unexpectedly. API was stopped; inspect the database before any recovery.' >&2
  exit 1
fi
zen_require_db_healthy
zen_verify_api_config
echo 'API deployment passed health checks; PostgreSQL container, network and volume identities are unchanged.'
