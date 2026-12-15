#!/bin/sh
set -eu

if [ "${ZEN_REMINDERS_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing reminders migration without the isolated approval marker.' >&2
  exit 1
fi

migrator_password="$(cat /run/secrets/reminders_it_migrator_password)"
export DATABASE_URL="postgresql://sathsec_zen_reminders_it_migrator:${migrator_password}@sathsec-zen-reminders-it-db:5432/sathsec_zen_reminders_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
node /run/reminders-it-db-preflight.mjs migrator
npx prisma migrate deploy --schema backend/prisma/schema.prisma
node /run/reminders-it-db-preflight.mjs configure-bootstrap
unset migrator_password DATABASE_URL DIRECT_URL
