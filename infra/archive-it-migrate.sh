#!/bin/sh
set -eu
if [ "${ZEN_ARCHIVE_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing archive migration without explicit isolated test approval.' >&2
  exit 1
fi
database=sathsec_zen_archive_it
if [ "${ZEN_ARCHIVE_IT_DATABASE:-}" = fresh ]; then database=sathsec_zen_archive_it_fresh; fi
migrator_password="$(cat /run/secrets/archive_it_migrator_password)"
export DATABASE_URL="postgresql://sathsec_zen_timetable_it_migrator:${migrator_password}@sathsec-zen-archive-it-db:5432/${database}?schema=public"
export DIRECT_URL="$DATABASE_URL"
node /run/archive-it-db-preflight.mjs migrator
npx prisma migrate deploy
npx prisma migrate status
node /run/archive-it-db-preflight.mjs configure-bootstrap
unset migrator_password DATABASE_URL DIRECT_URL
