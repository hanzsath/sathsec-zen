#!/bin/sh
set -eu
if [ "${ZEN_KNOWLEDGE_IT_APPROVED:-}" != yes ] || [ "${NODE_ENV:-}" != test ]; then
  echo 'Refusing Knowledge integration tests without the isolated approval marker.' >&2
  exit 1
fi
runtime_password="$(cat /run/secrets/knowledge_it_runtime_password)"
bootstrap_password="$(cat /run/secrets/knowledge_it_bootstrap_password)"
migrator_password="$(cat /run/secrets/knowledge_it_migrator_password)"
export DATABASE_URL="postgresql://sathsec_zen_knowledge_it_runtime:${runtime_password}@sathsec-zen-knowledge-it-db:5432/sathsec_zen_knowledge_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
export ZEN_KNOWLEDGE_IT_BOOTSTRAP_URL="postgresql://sathsec_zen_knowledge_it_bootstrap:${bootstrap_password}@sathsec-zen-knowledge-it-db:5432/sathsec_zen_knowledge_it?schema=public"
export ZEN_KNOWLEDGE_IT_FIXTURE_URL="postgresql://sathsec_zen_knowledge_it_migrator:${migrator_password}@sathsec-zen-knowledge-it-db:5432/sathsec_zen_knowledge_it?schema=public"
export KNOWLEDGE_STORAGE_DIR=/tmp/sathsec-zen-knowledge-it-storage
export KNOWLEDGE_STORAGE_QUOTA_BYTES=10000000
export KNOWLEDGE_MAX_UPLOAD_BYTES=5242880
mkdir -p "$KNOWLEDGE_STORAGE_DIR"
chmod 700 "$KNOWLEDGE_STORAGE_DIR"
unset runtime_password bootstrap_password migrator_password
node /workspace/scripts/knowledge-it-db-preflight.mjs runtime
if [ "${ZEN_SLEEP_ONLY:-no}" = yes ]; then
  npm run test:integration:sleep -w backend -- --reporter=dot
  exit 0
fi
npm run test:integration:knowledge -w backend -- --reporter=dot
npm run test:integration:dashboard -w backend -- --reporter=dot
npm run test:integration:sleep -w backend -- --reporter=dot
