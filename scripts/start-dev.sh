#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
npm run secrets:prepare
podman-compose -p sathsec-zen -f infra/compose.yml up -d db

attempt=0
until [ "$(podman inspect --format '{{.State.Health.Status}}' sathsec-zen-db 2>/dev/null || true)" = healthy ]; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    echo 'SatHSec-Zen database did not become healthy; inspect its container logs.' >&2
    exit 1
  fi
  sleep 2
done

podman-compose -p sathsec-zen -f infra/compose.yml run --no-deps --rm migrate
podman-compose -p sathsec-zen -f infra/compose.yml up -d --force-recreate backend
npm run dev -w frontend
