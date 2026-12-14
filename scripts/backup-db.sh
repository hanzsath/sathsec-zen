#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/zen.sh
zen_root_check
zen_require_rootless
zen_verify_db_attachment
zen_require_db_healthy
zen_verify_knowledge_volume

# Database and attachment bytes must be captured under the same API write stop.
zen_api_maintenance_active || { echo 'Enable the Zen API maintenance marker before taking a coordinated backup.' >&2; exit 1; }
zen_api_recovery_inhibited || { echo 'The Zen API restart inhibition is required for a coordinated backup.' >&2; exit 1; }
api_state="$(podman inspect --format '{{.State.Status}}' "$ZEN_API")"
[ "$api_state" != running ] || { echo 'Stop the Zen API before taking a coordinated backup.' >&2; exit 1; }
if zen_systemd_service_managed "$ZEN_API_UNIT" && systemctl --user is-active --quiet "$ZEN_API_UNIT"; then
  echo 'The Zen API systemd unit is still active; refusing a non-coordinated backup.' >&2
  exit 1
fi

backup_dir="${BACKUP_DIR:-$PWD/backups}"
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
base="$backup_dir/sathsec-zen-$stamp"
database_archive="$base.dump"
attachment_archive="$base-knowledge.tar.gz"
manifest="$base.manifest"
temporary_dir="$(mktemp -d "$backup_dir/.sathsec-zen-backup.XXXXXX")"
database_tmp="$temporary_dir/database.dump"
attachments_tmp="$temporary_dir/knowledge.tar.gz"
manifest_tmp="$temporary_dir/manifest"
published=0
cleanup() {
  status=$?
  trap - EXIT HUP INT TERM
  if [ "$published" -eq 0 ]; then rm -f "$database_archive" "$attachment_archive" "$manifest" "$database_archive.sha256" "$attachment_archive.sha256" "$manifest.sha256"; fi
  rm -rf "$temporary_dir"
  exit "$status"
}
trap cleanup EXIT HUP INT TERM
for path in "$database_archive" "$attachment_archive" "$manifest" "$database_archive.sha256" "$attachment_archive.sha256" "$manifest.sha256"; do
  [ ! -e "$path" ] || { echo 'A coordinated backup with this timestamp already exists; refusing to overwrite it.' >&2; exit 1; }
done

podman exec "$ZEN_DB" sh -c 'PGPASSWORD="$(cat /run/secrets/bootstrap_password)" pg_dump --format=custom --no-owner --username=sathsec_zen_bootstrap sathsec_zen' > "$database_tmp"
test -s "$database_tmp"
pg_restore --list "$database_tmp" >/dev/null

api_image="$(podman inspect --format '{{.Image}}' "$ZEN_API")"
podman run --rm --pull=never --network=none --user 1000:70 \
  --volume "$ZEN_KNOWLEDGE_VOLUME:/knowledge:ro,rprivate,rbind" \
  --entrypoint /bin/sh "$api_image" -c 'tar -C /knowledge -czf - .' > "$attachments_tmp"
test -s "$attachments_tmp"
podman run --rm --pull=never --network=none --user 0:0 \
  --volume "$attachments_tmp:/backup.tar.gz:ro,rprivate,rbind" \
  --entrypoint /bin/sh "$api_image" -c 'tar -tzf /backup.tar.gz >/dev/null'
attachment_count="$(podman run --rm --pull=never --network=none --user 1000:70 \
  --volume "$ZEN_KNOWLEDGE_VOLUME:/knowledge:ro,rprivate,rbind" \
  --entrypoint /bin/sh "$api_image" -c 'find /knowledge -type f -print | wc -l | tr -d " "')"

database_sha="$(sha256sum "$database_tmp" | awk '{print $1}')"
attachments_sha="$(sha256sum "$attachments_tmp" | awk '{print $1}')"
database_size="$(wc -c < "$database_tmp" | tr -d ' ')"
attachments_size="$(wc -c < "$attachments_tmp" | tr -d ' ')"
database_id="$(podman inspect --format '{{.Id}}' "$ZEN_DB")"
database_image="$(podman inspect --format '{{.Image}}' "$ZEN_DB")"
database_volume="$(podman volume inspect "$ZEN_VOLUME" --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
knowledge_volume="$(podman volume inspect "$ZEN_KNOWLEDGE_VOLUME" --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}')"
{
  printf 'format=sathsec-zen-coordinated-backup-v1\ncreated_utc=%s\ndatabase=sathsec_zen\n' "$stamp"
  printf 'database_container_id=%s\ndatabase_image_id=%s\ndatabase_volume=%s\n' "$database_id" "$database_image" "$database_volume"
  printf 'database_archive=%s\ndatabase_archive_bytes=%s\ndatabase_archive_sha256=%s\n' "$(basename "$database_archive")" "$database_size" "$database_sha"
  printf 'knowledge_volume=%s\nknowledge_archive=%s\nknowledge_archive_bytes=%s\n' "$knowledge_volume" "$(basename "$attachment_archive")" "$attachments_size"
  printf 'knowledge_archive_sha256=%s\nknowledge_file_count=%s\n' "$attachments_sha" "$attachment_count"
} > "$manifest_tmp"
chmod 600 "$database_tmp" "$attachments_tmp" "$manifest_tmp"

mv "$database_tmp" "$database_archive"
mv "$attachments_tmp" "$attachment_archive"
mv "$manifest_tmp" "$manifest"
printf '%s  %s\n' "$database_sha" "$(basename "$database_archive")" > "$database_archive.sha256"
printf '%s  %s\n' "$attachments_sha" "$(basename "$attachment_archive")" > "$attachment_archive.sha256"
manifest_sha="$(sha256sum "$manifest" | awk '{print $1}')"
printf '%s  %s\n' "$manifest_sha" "$(basename "$manifest")" > "$manifest.sha256"
chmod 600 "$database_archive" "$attachment_archive" "$manifest" "$database_archive.sha256" "$attachment_archive.sha256" "$manifest.sha256"
(cd "$backup_dir" && sha256sum --check \
  "$(basename "$database_archive").sha256" \
  "$(basename "$attachment_archive").sha256" \
  "$(basename "$manifest").sha256") >/dev/null
published=1
echo "Coordinated backup set created: $base"
echo "database_bytes=$database_size database_sha256=$database_sha"
echo "knowledge_bytes=$attachments_size knowledge_file_count=$attachment_count knowledge_sha256=$attachments_sha"
