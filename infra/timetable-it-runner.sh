#!/bin/sh
set -eu

if [ "${ZEN_TIMETABLE_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing timetable integration execution without the isolated approval marker.' >&2
  exit 1
fi

runtime_password="$(cat /run/secrets/timetable_it_runtime_password)"
export DATABASE_URL="postgresql://sathsec_zen_timetable_it_runtime:${runtime_password}@sathsec-zen-timetable-it-db:5432/sathsec_zen_timetable_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
bootstrap_password="$(cat /run/secrets/timetable_it_bootstrap_password)"
export ZEN_TIMETABLE_IT_BOOTSTRAP_URL="postgresql://sathsec_zen_timetable_it_bootstrap:${bootstrap_password}@sathsec-zen-timetable-it-db:5432/sathsec_zen_timetable_it?schema=public"
migrator_password="$(cat /run/secrets/timetable_it_migrator_password)"
export ZEN_TIMETABLE_IT_FIXTURE_URL="postgresql://sathsec_zen_timetable_it_migrator:${migrator_password}@sathsec-zen-timetable-it-db:5432/sathsec_zen_timetable_it?schema=public"
unset runtime_password bootstrap_password migrator_password
node /run/timetable-it-db-preflight.mjs runtime
node /run/timetable-it-db-preflight.mjs bootstrap
npm run test:integration:timetable -w backend -- --reporter=dot
