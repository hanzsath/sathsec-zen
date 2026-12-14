#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib/zen.sh"
zen_root_check
zen_require_rootless

if [[ "${1:-}" != --approved ]]; then
  echo 'Dry run only. Re-run with --approved to create the dedicated private Knowledge volume and perform a temporary access probe.'
  exit 0
fi
if podman volume exists "$ZEN_KNOWLEDGE_VOLUME"; then
  echo "Refusing to reuse an existing Knowledge volume: $ZEN_KNOWLEDGE_VOLUME" >&2
  exit 1
fi
podman image exists 62e463ace305813d50983e9f2f0f4c18c9166c476453e2d0ea4869459e843dcd || {
  echo 'The exact current M9 API image is unavailable for the isolated storage probe.' >&2; exit 1;
}
podman volume create --label io.sathsec-zen.project=sathsec-zen --label io.sathsec-zen.role=knowledge-attachments "$ZEN_KNOWLEDGE_VOLUME" >/dev/null
volume_mount="$(podman volume inspect "$ZEN_KNOWLEDGE_VOLUME" --format '{{.Mountpoint}}')"
created=1
cleanup() {
  status=$?
  trap - EXIT
  if [[ "$status" != 0 && "$created" == 1 ]] && podman volume exists "$ZEN_KNOWLEDGE_VOLUME"; then
    current="$(podman volume inspect "$ZEN_KNOWLEDGE_VOLUME" --format '{{.Name}}|{{.Driver}}|{{.Mountpoint}}|{{index .Labels "io.sathsec-zen.role"}}')"
    if [[ "$current" == "$ZEN_KNOWLEDGE_VOLUME|local|$volume_mount|knowledge-attachments" ]]; then podman volume rm "$ZEN_KNOWLEDGE_VOLUME" >/dev/null; fi
  fi
  exit "$status"
}
trap cleanup EXIT
podman unshare chown 1000:70 "$volume_mount"
podman unshare chmod 0700 "$volume_mount"
zen_verify_knowledge_volume
api_image=62e463ace305813d50983e9f2f0f4c18c9166c476453e2d0ea4869459e843dcd
podman run --rm --pull=never --network=none --user 1000:70 \
  --volume "$ZEN_KNOWLEDGE_VOLUME:/knowledge:rw,rprivate,rbind" \
  --entrypoint /bin/sh "$api_image" -ec '
    test "$(stat -c "%u:%g:%a" /knowledge)" = "1000:70:700"
    test -z "$(find /knowledge -mindepth 1 -maxdepth 1 -print -quit)"
    : > /knowledge/.m145-storage-probe
    test -f /knowledge/.m145-storage-probe
    rm /knowledge/.m145-storage-probe
    test -z "$(find /knowledge -mindepth 1 -maxdepth 1 -print -quit)"
  '

podman ps -a --no-trunc --format '{{.ID}} {{.Names}}' | while read -r container_id container_name; do
  [[ -n "$container_id" ]] || continue
  mounted="$(podman inspect --format '{{range .Mounts}}{{if eq .Name "sathsec-zen-knowledge-data"}}{{.Name}}{{end}}{{end}}' "$container_id")"
  [[ -z "$mounted" ]] || { echo "Unexpected container already mounts the Knowledge volume: $container_name" >&2; exit 1; }
done
zen_verify_knowledge_volume
echo "Private Knowledge storage provisioned and probe passed: volume=$ZEN_KNOWLEDGE_VOLUME path=$ZEN_KNOWLEDGE_STORAGE_DIR host_mount=$volume_mount owner_mode=1000:70:700"
