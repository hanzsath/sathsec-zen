#!/bin/sh
set -eu
if [ "${ZEN_ARCHIVE_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing M5.4B verification without explicit test approval.' >&2
  exit 1
fi
runtime_password="$(cat /run/secrets/archive_it_runtime_password)"
export DATABASE_URL="postgresql://sathsec_zen_timetable_it_runtime:${runtime_password}@sathsec-zen-archive-it-db:5432/sathsec_zen_archive_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
bootstrap_password="$(cat /run/secrets/archive_it_bootstrap_password)"
export ZEN_TIMETABLE_IT_BOOTSTRAP_URL="postgresql://sathsec_zen_timetable_it_bootstrap:${bootstrap_password}@sathsec-zen-archive-it-db:5432/sathsec_zen_archive_it?schema=public"
export ZEN_TIMETABLE_IT_PROFILE=m54b-archive
unset runtime_password bootstrap_password
node /run/archive-it-db-preflight.mjs runtime
DATABASE_URL="$ZEN_TIMETABLE_IT_BOOTSTRAP_URL" node /run/archive-it-db-preflight.mjs bootstrap
npm run test:integration:timetable -w backend -- --reporter=dot
