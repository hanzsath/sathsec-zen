#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
npm run api:stop
echo 'Stop the foreground frontend server with Ctrl-C. PostgreSQL remains running with its volume attached.'
