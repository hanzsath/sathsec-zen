#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
podman-compose -p sathsec-zen -f infra/compose.yml stop backend db
echo 'SatHSec-Zen services stopped. Persistent database volume was retained.'
