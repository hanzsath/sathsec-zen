#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
backup_dir="${BACKUP_DIR:-$PWD/backups}"
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
archive="$backup_dir/sathsec-zen-${stamp}.dump"
podman exec sathsec-zen-db sh -c 'PGPASSWORD="$(cat /run/secrets/bootstrap_password)" pg_dump --format=custom --no-owner --username=sathsec_zen_bootstrap sathsec_zen' > "$archive"
test -s "$archive"
sha256sum "$archive" > "$archive.sha256"
chmod 600 "$archive" "$archive.sha256"
echo "Backup created: $archive"
