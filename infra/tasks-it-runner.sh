#!/bin/sh
set -eu

if [ "${ZEN_TASKS_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing task integration execution without the isolated approval marker.' >&2
  exit 1
fi

migrator_password="$(cat /run/secrets/tasks_it_migrator_password)"
export DATABASE_URL="postgresql://sathsec_zen_tasks_it_migrator:${migrator_password}@sathsec-zen-tasks-it-db:5432/sathsec_zen_tasks_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
node /run/tasks-it-db-preflight.mjs migrator
npx prisma migrate deploy --schema backend/prisma/schema.prisma
export ZEN_TASKS_IT_FIXTURE_URL="$DATABASE_URL"

app_password="$(cat /run/secrets/tasks_it_app_password)"
unset migrator_password
export DATABASE_URL="postgresql://sathsec_zen_tasks_it_app:${app_password}@sathsec-zen-tasks-it-db:5432/sathsec_zen_tasks_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
unset app_password
node /run/tasks-it-db-preflight.mjs runtime
npm run test:integration:tasks -w backend -- --reporter=dot
