#!/bin/sh
set -eu

if [ "${ZEN_TIMETABLE_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing timetable migration without the isolated approval marker.' >&2
  exit 1
fi

migrator_password="$(cat /run/secrets/timetable_it_migrator_password)"
export DATABASE_URL="postgresql://sathsec_zen_timetable_it_migrator:${migrator_password}@sathsec-zen-timetable-it-db:5432/sathsec_zen_timetable_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
node /run/timetable-it-db-preflight.mjs migrator
npx prisma migrate deploy --schema backend/prisma/schema.prisma
node /run/timetable-it-db-preflight.mjs configure-bootstrap
unset migrator_password DATABASE_URL DIRECT_URL
