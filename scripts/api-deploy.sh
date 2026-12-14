#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

mode=dry-run
image="$ZEN_API_IMAGE"
profile=production
hold_maintenance=0
while (($#)); do
  case "$1" in
    --dry-run) mode=dry-run ;;
    --apply) mode=apply ;;
    --profile) shift; profile="${1:-}"; [[ "$profile" == production || "$profile" == development ]] || { echo '--profile must be production or development.' >&2; exit 64; } ;;
    --image) shift; image="${1:-}"; [[ -n "$image" ]] || { echo '--image requires a local image tag.' >&2; exit 64; } ;;
    --hold-maintenance) hold_maintenance=1 ;;
    *) echo 'Usage: npm run api:deploy -- [--dry-run|--apply] [--profile production|development] [--image IMAGE] [--hold-maintenance]' >&2; exit 64 ;;
  esac
  shift
done

zen_verify_db_attachment
zen_require_db_healthy
zen_verify_knowledge_volume
zen_verify_api_config
api_supervisor=podman-cli
if zen_systemd_service_managed "$ZEN_API_UNIT"; then api_supervisor=systemd-user; fi
if [[ "$mode" == apply && "$api_supervisor" == systemd-user ]] && zen_api_recovery_inhibited && ((hold_maintenance == 0)); then
  echo 'An existing API recovery inhibition is present; refusing deployment so an intentional maintenance stop cannot be cleared implicitly.' >&2
  echo 'Review the inhibition state and explicitly start the API with npm run api:start only when service recovery is intended.' >&2
  exit 1
fi
if [[ "$mode" == apply && "$hold_maintenance" == 1 ]] && { ! zen_api_recovery_inhibited || ! zen_api_maintenance_active; }; then
  echo 'Maintenance-first deployment requires both the API restart inhibition and write-blocking marker.' >&2
  exit 1
fi
[[ -r "$ZEN_APP_SECRET" ]] || { echo 'Runtime app secret is unavailable.' >&2; exit 1; }
podman image exists "$image" || { echo "API image is not available locally: $image" >&2; exit 1; }
db_before="$(zen_db_snapshot)"
knowledge_volume_before="$(podman volume inspect "$ZEN_KNOWLEDGE_VOLUME" --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
old_image="$(podman inspect --format '{{.Image}}' "$ZEN_API")"
old_profile="$(zen_api_runtime_profile)"
new_image="$(podman image inspect --format '{{.Id}}' "$image")"
api_port_before="$(podman inspect --format '{{json .HostConfig.PortBindings}}' "$ZEN_API")"
api_mounts_before="$(podman inspect --format '{{range .Mounts}}{{println .Destination}}{{end}}' "$ZEN_API" | sed '/^$/d' | sort | paste -sd' ' -)"
expected_mounts='/run/secrets/app_password'
expected_knowledge_mounts="$(printf '%s\n' /run/secrets/app_password "$ZEN_KNOWLEDGE_STORAGE_DIR" /run/sathsec-zen/maintenance | sort | paste -sd' ' -)"
[[ "$api_mounts_before" == "$expected_mounts" || "$api_mounts_before" == "$expected_knowledge_mounts" ]] || { echo 'API mount set differs from the approved runtime-only configuration.' >&2; exit 1; }
[[ "$api_port_before" == '{"4000/tcp":[{"HostIp":"127.0.0.1","HostPort":"4310"}]}' ]] || { echo 'API loopback port binding differs from the approved configuration.' >&2; exit 1; }

printf 'mode=%s\napi=%s\nold_image=%s\nold_runtime_profile=%s\nnew_image=%s\nnew_runtime_profile=%s\napi_supervisor=%s\ndatabase_snapshot=\n%s\n' "$mode" "$ZEN_API" "$old_image" "$old_profile" "$new_image" "$profile" "$api_supervisor" "$db_before"
echo 'Planned operation targets only sathsec-zen-api; it does not apply migrations or restore the database.'
if [[ "$mode" == dry-run ]]; then
  echo 'Dry run complete. Use --apply only after separate approval.'
  exit 0
fi

stamp="$(date -u +%Y%m%dT%H%M%S%N)"
rollback_tag="localhost/sathsec-zen-backend:rollback-$stamp"
podman tag "$old_image" "$rollback_tag"
echo "Previous API image retained as $rollback_tag"

if [[ "$api_supervisor" == systemd-user ]]; then
  if ! zen_api_recovery_inhibited; then zen_api_recovery_inhibit; fi
  if systemctl --user is-active --quiet "$ZEN_API_UNIT"; then systemctl --user stop "$ZEN_API_UNIT"; fi
fi
zen_api_maintenance_enable
if [[ "$(podman inspect --format '{{.State.Status}}' "$ZEN_API")" == running ]]; then
  podman stop --time 10 "$ZEN_API" >/dev/null
fi
podman rm "$ZEN_API" >/dev/null
if ! zen_run_api_image "$image" "$profile" >/dev/null || ! zen_wait_api; then
  if ((hold_maintenance)); then
    if podman container exists "$ZEN_API"; then
      if [[ "$(podman inspect --format '{{.State.Status}}' "$ZEN_API" 2>/dev/null || true)" == running ]]; then podman stop --time 10 "$ZEN_API" >/dev/null 2>&1 || true; fi
      podman rm "$ZEN_API" >/dev/null 2>&1 || true
    fi
    echo 'M14 candidate failed; the prior image is retained, no M9 API was restored, and maintenance remains active.' >&2
    exit 1
  fi
  echo 'New API failed liveness/readiness; restoring the previous API image only.' >&2
  if podman container exists "$ZEN_API"; then
    if [[ "$(podman inspect --format '{{.State.Status}}' "$ZEN_API" 2>/dev/null || true)" == running ]]; then
      podman stop --time 10 "$ZEN_API" >/dev/null 2>&1 || true
    fi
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
  if [[ "$api_supervisor" == systemd-user ]]; then zen_api_recovery_allow; fi
  if [[ "$api_supervisor" == systemd-user ]] && ! systemctl --user start "$ZEN_API_UNIT"; then
    echo 'Previous API image is healthy, but its systemd user supervisor did not start.' >&2
    exit 1
  fi
  zen_api_maintenance_clear
  echo 'Previous API image restored and healthy.' >&2
  exit 1
fi
if [[ "$(podman volume inspect "$ZEN_KNOWLEDGE_VOLUME" --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')" != "$knowledge_volume_before" ]]; then
  podman stop --time 10 "$ZEN_API" >/dev/null 2>&1 || true
  echo 'Knowledge storage volume identity changed unexpectedly; API was stopped.' >&2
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
if ((hold_maintenance)); then
  echo 'M14 API is ready with writes blocked; systemd inhibition and maintenance marker remain active.'
  exit 0
fi
if [[ "$api_supervisor" == systemd-user ]]; then zen_api_recovery_allow; fi
if [[ "$api_supervisor" == systemd-user ]] && ! systemctl --user start "$ZEN_API_UNIT"; then
  echo 'Candidate API is healthy but the systemd user supervisor failed; restoring the previous API image.' >&2
  zen_api_recovery_inhibit
  if podman container exists "$ZEN_API"; then
    if [[ "$(podman inspect --format '{{.State.Status}}' "$ZEN_API" 2>/dev/null || true)" == running ]]; then
      podman stop --time 10 "$ZEN_API" >/dev/null 2>&1 || true
    fi
    podman rm "$ZEN_API" >/dev/null 2>&1 || true
  fi
  if ! zen_run_api_image "$rollback_tag" "$old_profile" >/dev/null || ! zen_wait_api; then
    echo 'API supervisor activation failed and the previous API image did not become healthy; manual review is required.' >&2
    exit 1
  fi
  if [[ "$(zen_db_snapshot)" != "$db_before" ]]; then
    echo 'Database/network/volume identity changed unexpectedly during rollback.' >&2
    exit 1
  fi
  zen_api_recovery_allow
  if ! systemctl --user start "$ZEN_API_UNIT"; then
    echo 'Previous API image is healthy, but its systemd user supervisor did not start.' >&2
    exit 1
  fi
  echo 'Previous API image restored and healthy under systemd supervision.' >&2
  exit 1
fi
zen_api_maintenance_clear
echo 'API deployment passed health checks; PostgreSQL container, network and volume identities are unchanged.'
