#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

if [[ "${1:-}" != --approved ]]; then
  cat <<'MESSAGE'
Dry run only: this workflow creates a separate PostgreSQL test container, network and volume.
After separately approving that isolated environment, run: npm run auth:integration:test -- --approved
MESSAGE
  exit 0
fi

if podman container exists sathsec-zen-auth-it-db; then echo 'Refusing to reuse existing test container: sathsec-zen-auth-it-db' >&2; exit 1; fi
if podman network exists sathsec-zen-auth-it-net; then echo 'Refusing to reuse existing test network: sathsec-zen-auth-it-net' >&2; exit 1; fi
if podman volume exists sathsec-zen-auth-it-pgdata; then echo 'Refusing to reuse existing test volume: sathsec-zen-auth-it-pgdata' >&2; exit 1; fi
node scripts/prepare-auth-it-secrets.mjs --approved
podman-compose -p sathsec-zen-auth-it -f infra/compose.auth-it.yml build auth-it-runner
podman-compose -p sathsec-zen-auth-it -f infra/compose.auth-it.yml up -d auth-it-db

for attempt in $(seq 1 60); do
  health="$(podman inspect --format '{{.State.Health.Status}}' sathsec-zen-auth-it-db 2>/dev/null || true)"
  [[ "$health" == healthy ]] && break
  sleep 2
done
[[ "$(podman inspect --format '{{.State.Health.Status}}' sathsec-zen-auth-it-db)" == healthy ]] || { echo 'Isolated test PostgreSQL did not become healthy; leaving it for explicit review.' >&2; exit 1; }
podman-compose -p sathsec-zen-auth-it -f infra/compose.auth-it.yml run --no-deps --rm auth-it-runner
echo 'Integration test run completed. Test DB/container/volume remain for review; remove only after approval.'
