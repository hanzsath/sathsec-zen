#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

role="${1:-}"
case "$role" in
  db)
    container="$ZEN_DB"
    zen_verify_db_attachment
    configured_image="$(podman inspect --format '{{.Config.Image}}' "$ZEN_DB")"
    [[ "$configured_image" == 'docker.io/library/postgres:16-alpine' ]] || {
      echo 'Zen PostgreSQL container image configuration is unexpected.' >&2
      exit 1
    }
    db_timeout="${ZEN_SYSTEMD_DB_READY_TIMEOUT_SECONDS:-90}"
    [[ "$db_timeout" =~ ^[0-9]+$ ]] && ((db_timeout >= 1 && db_timeout <= 300)) || {
      echo 'Database readiness timeout must be between 1 and 300 seconds.' >&2
      exit 64
    }
    ;;
  api)
    container="$ZEN_API"
    zen_verify_db_attachment
    zen_verify_api_config
    [[ "$(zen_api_runtime_profile)" == production ]] || {
      echo 'Automatic API supervision requires the reviewed production profile.' >&2
      exit 1
    }
    timeout="${ZEN_SYSTEMD_DB_READY_TIMEOUT_SECONDS:-90}"
    [[ "$timeout" =~ ^[0-9]+$ ]] && ((timeout >= 1 && timeout <= 300)) || {
      echo 'Database readiness timeout must be between 1 and 300 seconds.' >&2
      exit 64
    }
    deadline=$((SECONDS + timeout))
    while ((SECONDS < deadline)); do
      state="$(podman inspect --format '{{.State.Status}}' "$ZEN_DB" 2>/dev/null || true)"
      health="$(podman inspect --format '{{.State.Health.Status}}' "$ZEN_DB" 2>/dev/null || true)"
      [[ "$state" == running && "$health" == healthy ]] && break
      sleep 1
    done
    zen_require_db_healthy || {
      echo "PostgreSQL did not become healthy within ${timeout}s; the API was not started." >&2
      exit 1
    }
    ;;
  *)
    echo 'Usage: zen-container-supervisor.sh db|api' >&2
    exit 64
    ;;
esac

zen_require_container "$container"
policy="$(podman inspect --format '{{.HostConfig.RestartPolicy.Name}}' "$container")"
[[ "$policy" == unless-stopped ]] || {
  echo "Unexpected restart policy for $container; refusing competing supervision." >&2
  exit 1
}
state="$(podman inspect --format '{{.State.Status}}' "$container")"
if [[ "$role" == db ]]; then
  SECONDS=0
  if [[ "$state" == running ]]; then
    podman attach --no-stdin --sig-proxy=false "$container" &
  elif [[ "$state" == created || "$state" == exited || "$state" == stopped ]]; then
    podman start --attach --sig-proxy=false "$container" &
  else
    echo "Cannot supervise $container in state '$state'." >&2
    exit 1
  fi
  attach_pid=$!
  stopping=0
  trap 'stopping=1' TERM INT
  started_at=$SECONDS
  health_seen=0
  unhealthy_checks=0

  while kill -0 "$attach_pid" 2>/dev/null && jobs -pr | grep -Fxq "$attach_pid"; do
    if ((stopping)); then
      set +e
      wait "$attach_pid"
      set -e
      # systemd deliberately stops the attached client at the same time as
      # this supervisor. Do not report that expected signal as a DB failure.
      exit 0
    fi

    current_state="$(podman inspect --format '{{.State.Status}}' "$container" 2>/dev/null || true)"
    [[ "$current_state" == running ]] || break
    health="$(podman inspect --format '{{.State.Health.Status}}' "$container" 2>/dev/null || true)"
    case "$health" in
      healthy)
        health_seen=1
        unhealthy_checks=0
        ;;
      unhealthy)
        if ((health_seen)); then
          unhealthy_checks=$((unhealthy_checks + 1))
        elif ((SECONDS - started_at >= db_timeout)); then
          unhealthy_checks=3
        fi
        if ((unhealthy_checks >= 3)); then
          echo 'PostgreSQL health remained unhealthy; stopping the existing container for bounded systemd recovery.' >&2
          podman stop --time 20 "$container" >/dev/null || true
          set +e
          wait "$attach_pid"
          set -e
          exit 1
        fi
        ;;
      starting)
        if ((SECONDS - started_at >= db_timeout)); then
          echo "PostgreSQL health did not become ready within ${db_timeout}s; stopping the existing container for bounded systemd recovery." >&2
          podman stop --time 20 "$container" >/dev/null || true
          set +e
          wait "$attach_pid"
          set -e
          exit 1
        fi
        ;;
      *)
        echo 'PostgreSQL health status is unavailable; failing closed.' >&2
        podman stop --time 20 "$container" >/dev/null 2>&1 || true
        set +e
        wait "$attach_pid"
        set -e
        exit 1
        ;;
    esac
    sleep 5
  done

  if ((stopping)); then
    set +e
    wait "$attach_pid"
    set -e
    exit 0
  fi
  set +e
  wait "$attach_pid"
  attach_status=$?
  set -e
  exit "$attach_status"
fi

health_grace="${ZEN_API_HEALTH_STARTUP_GRACE_SECONDS:-30}"
health_interval="${ZEN_API_HEALTH_CHECK_INTERVAL_SECONDS:-5}"
health_failure_limit="${ZEN_API_HEALTH_FAILURE_LIMIT:-3}"
[[ "$health_grace" =~ ^[0-9]{1,3}$ ]] && ((10#$health_grace <= 300)) || { echo 'API health startup grace must be between 0 and 300 seconds.' >&2; exit 64; }
[[ "$health_interval" =~ ^[0-9]{1,2}$ ]] && ((10#$health_interval >= 1 && 10#$health_interval <= 60)) || { echo 'API health interval must be between 1 and 60 seconds.' >&2; exit 64; }
[[ "$health_failure_limit" =~ ^[0-9]{1,2}$ ]] && ((10#$health_failure_limit >= 1 && 10#$health_failure_limit <= 10)) || { echo 'API health failure limit must be between 1 and 10.' >&2; exit 64; }

SECONDS=0
case "$state" in
  running)
    podman attach --no-stdin --sig-proxy=false "$container" &
    ;;
  created|exited|stopped)
    podman start --attach --sig-proxy=false "$container" &
    ;;
  *)
    echo "Cannot supervise $container in state '$state'." >&2
    exit 1
    ;;
esac
attach_pid=$!
stopping=0
trap 'stopping=1' TERM INT
started_at=$SECONDS
failed_probes=0

while kill -0 "$attach_pid" 2>/dev/null && jobs -pr | grep -Fxq "$attach_pid"; do
  if ((stopping)); then
    set +e
    wait "$attach_pid"
    set -e
    exit 0
  fi
  api_state="$(podman inspect --format '{{.State.Status}}' "$container" 2>/dev/null || true)"
  [[ "$api_state" == running ]] || break
  if ((SECONDS - started_at >= health_grace)); then
    # Do not restart the API for a database outage. The DB unit's recovery
    # hook queues the normal API restart after PostgreSQL is healthy again.
    if zen_require_db_healthy >/dev/null 2>&1; then
      live_status="$(curl --connect-timeout 2 --max-time 4 --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4310/api/v1/health/live 2>/dev/null || true)"
      if [[ "$live_status" == 200 ]]; then
        failed_probes=0
      else
        failed_probes=$((failed_probes + 1))
        if ((failed_probes >= health_failure_limit)); then
          echo "API liveness failed ${failed_probes} consecutive checks while PostgreSQL was healthy; stopping the existing container for bounded systemd recovery." >&2
          podman stop --time 20 "$container" >/dev/null || true
          set +e
          wait "$attach_pid"
          set -e
          exit 1
        fi
      fi
    else
      failed_probes=0
    fi
  fi
  sleep "$health_interval"
done

if ((stopping)); then
  set +e
  wait "$attach_pid"
  set -e
  exit 0
fi
set +e
wait "$attach_pid"
attach_status=$?
set -e
exit "$attach_status"
