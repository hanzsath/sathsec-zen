#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
backup_dir="${BACKUP_DIR:-$PWD/backups}"
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
archive="$backup_dir/sathsec-zen-${stamp}.dump"
checksum="$archive.sha256"
temporary_archive="$archive.tmp.$$"
temporary_checksum="$checksum.tmp.$$"
if [ -e "$archive" ] || [ -e "$checksum" ]; then
  echo 'A backup with this timestamp already exists; refusing to overwrite it.' >&2
  exit 1
fi
trap 'rm -f "$temporary_archive" "$temporary_checksum"' EXIT HUP INT TERM
podman exec sathsec-zen-db sh -c 'PGPASSWORD="$(cat /run/secrets/bootstrap_password)" pg_dump --format=custom --no-owner --username=sathsec_zen_bootstrap sathsec_zen' > "$temporary_archive"
test -s "$temporary_archive"
pg_restore --list "$temporary_archive" >/dev/null
mv -n "$temporary_archive" "$archive"
test -s "$archive"
sha256sum "$archive" > "$temporary_checksum"
mv -n "$temporary_checksum" "$checksum"
sha256sum --check "$checksum" >/dev/null
chmod 600 "$archive" "$checksum"
echo "Backup created: $archive"
