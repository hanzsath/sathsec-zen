#!/bin/sh
set -eu
if [ "${ZEN_KNOWLEDGE_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing Knowledge migration without the isolated approval marker.' >&2
  exit 1
fi
password="$(cat /run/secrets/knowledge_it_migrator_password)"
export DATABASE_URL="postgresql://sathsec_zen_knowledge_it_migrator:${password}@sathsec-zen-knowledge-it-db:5432/sathsec_zen_knowledge_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
unset password
node /workspace/scripts/knowledge-it-db-preflight.mjs migrator
./node_modules/.bin/prisma migrate deploy --schema backend/prisma/schema.prisma
./node_modules/.bin/prisma migrate status --schema backend/prisma/schema.prisma
node /workspace/scripts/knowledge-it-bootstrap-grants.mjs
