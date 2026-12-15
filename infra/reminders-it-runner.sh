#!/bin/sh
set -eu

if [ "${ZEN_REMINDERS_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing reminders integration execution without the isolated approval marker.' >&2
  exit 1
fi

runtime_password="$(cat /run/secrets/reminders_it_runtime_password)"
export DATABASE_URL="postgresql://sathsec_zen_reminders_it_runtime:${runtime_password}@sathsec-zen-reminders-it-db:5432/sathsec_zen_reminders_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
bootstrap_password="$(cat /run/secrets/reminders_it_bootstrap_password)"
export ZEN_REMINDERS_IT_BOOTSTRAP_URL="postgresql://sathsec_zen_reminders_it_bootstrap:${bootstrap_password}@sathsec-zen-reminders-it-db:5432/sathsec_zen_reminders_it?schema=public"
migrator_password="$(cat /run/secrets/reminders_it_migrator_password)"
export ZEN_REMINDERS_IT_FIXTURE_URL="postgresql://sathsec_zen_reminders_it_migrator:${migrator_password}@sathsec-zen-reminders-it-db:5432/sathsec_zen_reminders_it?schema=public"
unset runtime_password bootstrap_password migrator_password
node /run/reminders-it-db-preflight.mjs runtime
node /run/reminders-it-db-preflight.mjs bootstrap
npm run test:integration:reminders -w backend -- --reporter=dot
