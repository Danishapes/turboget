#!/usr/bin/env bash
# Desinstala TurboGet de este usuario.
#
#   --purge     Borra también los ajustes y el historial de descargas
#               (~/.config/turboget y ~/.turboget). Los archivos descargados no se tocan.
#   -y, --yes   No pedir confirmación
#
# Only removes files that point at this installation, so another copy installed with
# --dir somewhere else keeps working.

# Keep in sync with BROWSER_DIRS in scripts/linux/installer.sh.
BROWSER_DIRS=(
  google-chrome google-chrome-beta google-chrome-unstable chromium
  BraveSoftware/Brave-Browser microsoft-edge microsoft-edge-beta microsoft-edge-dev
  vivaldi opera
)
# Keep in sync with FLATPAK_BROWSERS in scripts/linux/installer.sh.
FLATPAK_BROWSERS=(
  com.google.Chrome com.google.ChromeDev com.brave.Browser com.microsoft.Edge
  org.chromium.Chromium io.github.ungoogled_software.ungoogled_chromium
  com.vivaldi.Vivaldi com.opera.Opera
)

main() {
  set -euo pipefail
  local HERE
  HERE="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"
  local DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
  local CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
  local HOST_NAME="com.turboget.downloader"
  local PURGE=0 YES=0

  while [ $# -gt 0 ]; do
    case "$1" in
      --purge) PURGE=1 ;;
      -y | --yes) YES=1 ;;
      -h | --help) sed -n '2,/^#   -y/p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
      *) echo "Opción desconocida: $1" >&2; exit 1 ;;
    esac
    shift
  done

  if [ ! -f "$HERE/.turboget-install" ]; then
    echo "Esta carpeta no parece una instalación de TurboGet: $HERE" >&2
    exit 1
  fi
  if [ "$YES" != 1 ] && [ -t 0 ]; then
    local answer=""
    read -r -p "¿Desinstalar TurboGet de $HERE? [s/N] " answer || true
    case "$answer" in [sSyY]*) ;; *) echo "Cancelado."; exit 0 ;; esac
  fi

  # Close TurboGet and any native host the browser started from this install.
  if command -v pgrep >/dev/null 2>&1 && pgrep -f -- "$HERE/turboget-bin" >/dev/null 2>&1; then
    echo "Cerrando TurboGet..."
    pkill -TERM -f -- "$HERE/turboget-bin" 2>/dev/null || true
    local i
    for i in 1 2 3 4 5 6 7 8 9 10; do
      pgrep -f -- "$HERE/turboget-bin" >/dev/null 2>&1 || break
      sleep 0.5
    done
    pkill -KILL -f -- "$HERE/turboget-bin" 2>/dev/null || true
  fi

  refers_here() { [ -f "$1" ] && grep -qF -- "$HERE/" "$1"; }

  local dir file
  for dir in "${BROWSER_DIRS[@]}"; do
    file="$CONFIG_HOME/$dir/NativeMessagingHosts/$HOST_NAME.json"
    if refers_here "$file"; then rm -f "$file"; fi
  done

  # Take back only the read-only access to our extension folder that the installer gave to
  # Flatpak browsers; other overrides in those files are left alone.
  local app ofile tmp line entry="$HERE/extension:ro;"
  for app in "${FLATPAK_BROWSERS[@]}"; do
    ofile="$DATA_HOME/flatpak/overrides/$app"
    if [ -f "$ofile" ] && grep -qF -- "$entry" "$ofile"; then
      tmp="$(mktemp)"
      while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in filesystems=*) line="${line//"$entry"/}" ;; esac
        [ "$line" = "filesystems=" ] && continue
        printf '%s\n' "$line"
      done <"$ofile" >"$tmp"
      cat "$tmp" >"$ofile"
      rm -f "$tmp"
    fi
  done

  local desktop_dir=""
  if command -v xdg-user-dir >/dev/null 2>&1; then desktop_dir="$(xdg-user-dir DESKTOP 2>/dev/null || true)"; fi
  [ -n "$desktop_dir" ] || desktop_dir="$HOME/Desktop"
  for file in "$DATA_HOME/applications/turboget.desktop" "$desktop_dir/turboget.desktop" \
    "$CONFIG_HOME/autostart/turboget.desktop"; do
    if refers_here "$file"; then rm -f "$file"; fi
  done
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database -q "$DATA_HOME/applications" >/dev/null 2>&1 || true
  fi

  local link="$HOME/.local/bin/turboget"
  if [ -L "$link" ] && [ "$(readlink "$link")" = "$HERE/turboget" ]; then rm -f "$link"; fi

  local size
  for size in 16 32 48 128 256; do
    rm -f "$DATA_HOME/icons/hicolor/${size}x${size}/apps/turboget.png"
  done

  if [ "$PURGE" = 1 ]; then
    rm -rf "$CONFIG_HOME/turboget" "$HOME/.turboget"
  fi

  rm -rf "$HERE"

  echo "✔ TurboGet se ha desinstalado."
  if [ "$PURGE" != 1 ]; then
    echo "  Tus ajustes y el historial siguen en $CONFIG_HOME/turboget (usa --purge para borrarlos)."
  fi
  echo "  Quita también la extensión desde chrome://extensions de tu navegador."
}

# Wrapped in a function so bash has parsed everything before this folder is deleted.
main "$@"
exit $?
