#!/bin/sh
set -eu
app_password="$(cat /run/secrets/auth_it_app_password)"
migrator_password="$(cat /run/secrets/auth_it_migrator_password)"
export ZEN_AUTH_IT_APPROVED=yes
export NODE_ENV=test
export LOG_LEVEL=silent
export LOGIN_REQUESTS_PER_MINUTE=200
export API_PORT=4000
export TRUSTED_ORIGINS=http://localhost:5174
export DATABASE_URL="postgresql://sathsec_zen_auth_it_migrator:${migrator_password}@sathsec-zen-auth-it-db:5432/sathsec_zen_auth_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
npx prisma migrate deploy --schema backend/prisma/schema.prisma
export DATABASE_URL="postgresql://sathsec_zen_auth_it_app:${app_password}@sathsec-zen-auth-it-db:5432/sathsec_zen_auth_it?schema=public"
export DIRECT_URL="$DATABASE_URL"
unset app_password migrator_password
npm run test:integration:auth -w backend
