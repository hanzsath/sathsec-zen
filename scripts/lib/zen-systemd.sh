#!/usr/bin/env bash

# The user units are optional until an owner-approved installation. Lifecycle
# scripts retain their direct Podman behavior when no Zen unit is enabled/active.
ZEN_API_INHIBIT_FILE="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/sathsec-zen-api.inhibit"
ZEN_API_MAINTENANCE_FILE="${ZEN_TEST_MAINTENANCE_FILE:-$ZEN_ROOT/infra/runtime/maintenance}"

zen_systemd_service_managed() {
  local unit="${1:-}"
  [[ "$unit" == "$ZEN_DB_UNIT" || "$unit" == "$ZEN_API_UNIT" ]] || return 64
  command -v systemctl >/dev/null 2>&1 || return 1
  systemctl --user is-active --quiet "$unit" 2>/dev/null ||
    systemctl --user is-enabled --quiet "$unit" 2>/dev/null
}

zen_systemd_stop_if_managed() {
  local unit="${1:-}"
  if zen_systemd_service_managed "$unit"; then
    systemctl --user stop "$unit"
  fi
}

zen_systemd_start_if_managed() {
  local unit="${1:-}"
  if zen_systemd_service_managed "$unit"; then
    systemctl --user start "$unit"
  fi
}

zen_api_recovery_inhibited() {
  [[ -e "$ZEN_API_INHIBIT_FILE" ]]
}

zen_api_maintenance_active() {
  [[ -f "$ZEN_API_MAINTENANCE_FILE" && ! -L "$ZEN_API_MAINTENANCE_FILE" && -s "$ZEN_API_MAINTENANCE_FILE" ]]
}

zen_api_maintenance_enable() {
  local runtime_dir
  runtime_dir="$(dirname "$ZEN_API_MAINTENANCE_FILE")"
  [[ ! -L "$runtime_dir" ]] || { echo 'Maintenance control directory must not be a symlink.' >&2; return 1; }
  mkdir -p -- "$runtime_dir"
  [[ -O "$runtime_dir" && ! -L "$ZEN_API_MAINTENANCE_FILE" ]] || { echo 'Maintenance control path has unexpected ownership or type.' >&2; return 1; }
  (umask 022; printf 'maintenance\n' > "$ZEN_API_MAINTENANCE_FILE")
  chmod 0644 "$ZEN_API_MAINTENANCE_FILE"
}

zen_api_maintenance_clear() {
  [[ -e "$ZEN_API_MAINTENANCE_FILE" ]] || return 0
  [[ -f "$ZEN_API_MAINTENANCE_FILE" && ! -L "$ZEN_API_MAINTENANCE_FILE" && -O "$ZEN_API_MAINTENANCE_FILE" ]] || {
    echo 'Maintenance control file is missing or has unexpected ownership.' >&2; return 1;
  }
  : > "$ZEN_API_MAINTENANCE_FILE"
  chmod 0644 "$ZEN_API_MAINTENANCE_FILE"
}

zen_api_recovery_inhibit() {
  local runtime_dir
  runtime_dir="$(dirname "$ZEN_API_INHIBIT_FILE")"
  [[ -d "$runtime_dir" && -O "$runtime_dir" && ! -L "$ZEN_API_INHIBIT_FILE" ]] || {
    echo 'The private user runtime directory is unavailable; refusing an uncoordinated API stop.' >&2
    return 1
  }
  (umask 077; : > "$ZEN_API_INHIBIT_FILE")
}

zen_api_recovery_allow() {
  [[ ! -L "$ZEN_API_INHIBIT_FILE" ]] || {
    echo 'The API recovery inhibition path is unexpected; refusing to remove it.' >&2
    return 1
  }
  rm -f -- "$ZEN_API_INHIBIT_FILE"
}
