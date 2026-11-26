#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
npm run db:start
npm run api:start
npm run frontend:dev
