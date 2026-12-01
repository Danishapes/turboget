#!/usr/bin/env bash
# TurboGet @VERSION@ - instalador para Linux (PCs de 64 bits, x86_64)
#
# Uso:
#   chmod +x TurboGet_Installer_v@VERSION@_linux_x64.run
#   ./TurboGet_Installer_v@VERSION@_linux_x64.run [opciones]
#
# Opciones:
#   --dir RUTA      Carpeta de instalación (por defecto: ~/.local/share/turboget)
#   --no-desktop    No crear el acceso directo en el escritorio
#   --no-launch     No abrir TurboGet al terminar
#   -y, --yes       No preguntar nada (usar las opciones por defecto)
#   --uninstall     Desinstalar TurboGet
#   -h, --help      Mostrar esta ayuda
#
# Se instala solo para tu usuario: no hace falta sudo.
#
# This file is scripts/linux/installer.sh; scripts/package-linux.mjs fills in the
# placeholders and appends the app as an xz-compressed tar after the marker line.

if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi

# Chromium-based browsers that read ~/.config/<dir>/NativeMessagingHosts.
# Keep in sync with LINUX_BROWSER_CONFIG_DIRS in packages/native-host/src/register.ts.
BROWSER_DIRS=(
  google-chrome google-chrome-beta google-chrome-unstable chromium
  BraveSoftware/Brave-Browser microsoft-edge microsoft-edge-beta microsoft-edge-dev
  vivaldi opera
)
# Chromium-based browsers from Flathub. Keep in sync with scripts/linux/uninstall.sh.
FLATPAK_BROWSERS=(
  com.google.Chrome com.google.ChromeDev com.brave.Browser com.microsoft.Edge
  org.chromium.Chromium io.github.ungoogled_software.ungoogled_chromium
  com.vivaldi.Vivaldi com.opera.Opera
)
STAGE=""
trap '[ -n "$STAGE" ] && rm -rf "$STAGE"' EXIT

main() {
  set -euo pipefail

  local VERSION="@VERSION@"
  local EXTENSION_ID="@EXTENSION_ID@"
  local HOST_NAME="com.turboget.downloader"
  local SELF
  SELF="$(readlink -f "$0")"

  local C_RESET="" C_BOLD="" C_RED="" C_GREEN="" C_YELLOW="" C_BLUE=""
  if [ -t 1 ]; then
    C_RESET=$'\e[0m' C_BOLD=$'\e[1m' C_RED=$'\e[31m' C_GREEN=$'\e[32m' C_YELLOW=$'\e[33m' C_BLUE=$'\e[34m'
  fi
  info() { printf '%s==>%s %s\n' "$C_BLUE$C_BOLD" "$C_RESET" "$*"; }
  warn() { printf '%s!%s %s\n' "$C_YELLOW$C_BOLD" "$C_RESET" "$*" >&2; }
  notify_gui() {
    # Started by double-click (no terminal): tell the user through a desktop notification.
    if [ ! -t 1 ] && command -v notify-send >/dev/null 2>&1; then
      notify-send -i dialog-information "TurboGet" "$1" 2>/dev/null || true
    fi
  }
  die() {
    printf '%sError:%s %s\n' "$C_RED$C_BOLD" "$C_RESET" "$*" >&2
    notify_gui "Error: $*"
    exit 1
  }
  ask() { # ask "Pregunta" -> sí por defecto; sin terminal o con --yes también es sí
    if [ "$ASSUME_YES" = 1 ] || [ ! -t 0 ]; then return 0; fi
    local answer=""
    read -r -p "$1 [S/n] " answer || return 0
    case "$answer" in [nN]*) return 1 ;; *) return 0 ;; esac
  }
  usage() { sed -n '2,/^# Se instala/p' "$SELF" | sed 's/^# \{0,1\}//'; }

  local INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/turboget"
  local DESKTOP_SHORTCUT=ask LAUNCH=ask ASSUME_YES=0 ACTION=install
  while [ $# -gt 0 ]; do
    case "$1" in
      --dir)
        [ $# -ge 2 ] || die "--dir necesita una ruta"
        INSTALL_DIR="$2"
        shift 2
        ;;
      --dir=*) INSTALL_DIR="${1#--dir=}"; shift ;;
      --no-desktop) DESKTOP_SHORTCUT=no; shift ;;
      --no-launch) LAUNCH=no; shift ;;
      -y | --yes) ASSUME_YES=1; shift ;;
      --uninstall) ACTION=uninstall; shift ;;
      -h | --help) usage; exit 0 ;;
      *) die "Opción desconocida: $1 (usa --help para ver las opciones)" ;;
    esac
  done

  case "$INSTALL_DIR" in /*) ;; *) INSTALL_DIR="$PWD/$INSTALL_DIR" ;; esac
  INSTALL_DIR="${INSTALL_DIR%/}"
  case "$INSTALL_DIR" in
    *[\"\`\$\\%]*) die "La carpeta de instalación no puede contener \" \` \$ \\ ni %: $INSTALL_DIR" ;;
  esac

  if [ "$ACTION" = uninstall ]; then
    [ -x "$INSTALL_DIR/uninstall.sh" ] || die "TurboGet no está instalado en $INSTALL_DIR"
    if [ "$ASSUME_YES" = 1 ]; then exec "$INSTALL_DIR/uninstall.sh" --yes; fi
    exec "$INSTALL_DIR/uninstall.sh"
  fi

  # --- Requirements -----------------------------------------------------------------------
  [ "$(uname -s)" = Linux ] || die "Este instalador es para Linux."
  case "$(uname -m)" in
    x86_64 | amd64) ;;
    *) die "Este instalador es para PCs de 64 bits (x86_64) y este equipo es $(uname -m)." ;;
  esac
  if [ "$(id -u)" = 0 ]; then
    if [ -n "${SUDO_USER:-}" ]; then
      die "No uses sudo: TurboGet se instala solo para tu usuario. Ejecútalo así: $0"
    fi
    warn "Estás instalando como root: TurboGet quedará instalado solo para root."
  fi
  local tool
  for tool in tar xz awk tail; do
    command -v "$tool" >/dev/null 2>&1 ||
      die "Falta la herramienta '$tool'. Instálala (en Ubuntu/Debian: sudo apt install xz-utils tar gawk) y vuelve a intentarlo."
  done
  if [ -e "$INSTALL_DIR" ] && [ ! -d "$INSTALL_DIR" ]; then
    die "$INSTALL_DIR existe y no es una carpeta."
  fi
  if [ -d "$INSTALL_DIR" ] && [ ! -f "$INSTALL_DIR/.turboget-install" ] &&
    [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
    die "$INSTALL_DIR ya existe y no es una instalación de TurboGet. Elige otra carpeta con --dir."
  fi

  local DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
  local CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
  local BIN_DIR="$HOME/.local/bin"

  printf '\n%sTurboGet %s%s - instalador para Linux\n\n' "$C_BOLD" "$VERSION" "$C_RESET"
  if [ -f "$INSTALL_DIR/.turboget-install" ]; then
    info "Actualizando la instalación de $INSTALL_DIR ($(head -n 1 "$INSTALL_DIR/.turboget-install" 2>/dev/null || echo '?') -> $VERSION)"
  fi

  # --- Unpack next to the target, then swap (an update never leaves a half-copied app) ------
  local payload_line
  payload_line="$(awk '/^__TURBOGET_PAYLOAD_BELOW__$/ { print NR + 1; exit }' "$SELF")"
  [ -n "$payload_line" ] || die "El instalador está dañado (no contiene la aplicación). Vuelve a descargarlo."
  mkdir -p "$(dirname "$INSTALL_DIR")" || die "No se pudo crear $(dirname "$INSTALL_DIR")"
  STAGE="$INSTALL_DIR.new-$$"
  rm -rf "$STAGE"
  mkdir -p "$STAGE"
  info "Descomprimiendo TurboGet (puede tardar un poco)..."
  if ! tail -n +"$payload_line" "$SELF" | tar -xJ --no-same-owner -C "$STAGE"; then
    die "No se pudo descomprimir. El archivo puede estar incompleto (vuelve a descargarlo) o el disco está lleno."
  fi

  # TurboGet keeps running in the tray, and the browser may have started its native host:
  # close both so the old files can be replaced (same as the Windows installer).
  stop_turboget() {
    command -v pgrep >/dev/null 2>&1 || return 0
    local pattern="$INSTALL_DIR/turboget-bin" i
    pgrep -f -- "$pattern" >/dev/null 2>&1 || return 0
    info "Cerrando TurboGet..."
    pkill -TERM -f -- "$pattern" 2>/dev/null || true
    for i in 1 2 3 4 5 6 7 8 9 10; do
      pgrep -f -- "$pattern" >/dev/null 2>&1 || return 0
      sleep 0.5
    done
    pkill -KILL -f -- "$pattern" 2>/dev/null || true
    sleep 0.5
  }
  stop_turboget
  if [ -d "$INSTALL_DIR" ]; then
    rm -rf "$INSTALL_DIR" || die "No se pudo reemplazar la versión anterior en $INSTALL_DIR"
  fi
  mv "$STAGE" "$INSTALL_DIR"
  STAGE=""

  # --- Command, icons and menu entry --------------------------------------------------------
  mkdir -p "$BIN_DIR"
  ln -sfn "$INSTALL_DIR/turboget" "$BIN_DIR/turboget"

  local size src
  for size in 16 32 48 128 256; do
    if [ "$size" = 256 ]; then
      src="$INSTALL_DIR/resources/app/assets/icon.png"
    else
      src="$INSTALL_DIR/extension/icons/icon-$size.png"
    fi
    [ -f "$src" ] || continue
    mkdir -p "$DATA_HOME/icons/hicolor/${size}x${size}/apps"
    cp -f "$src" "$DATA_HOME/icons/hicolor/${size}x${size}/apps/turboget.png"
  done
  # Only refresh an icon cache that already exists: creating one in the user folder would
  # hide icons that other apps add later.
  if [ -f "$DATA_HOME/icons/hicolor/icon-theme.cache" ] && command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t -q "$DATA_HOME/icons/hicolor" >/dev/null 2>&1 || true
  fi

  local apps_dir="$DATA_HOME/applications"
  mkdir -p "$apps_dir"
  cat >"$apps_dir/turboget.desktop" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=TurboGet
GenericName=Gestor de descargas
GenericName[en]=Download Manager
Comment=Acelera tus descargas con varias conexiones y captura vídeos del navegador
Comment[en]=Speeds up downloads with multiple connections and grabs videos from the browser
Exec="$INSTALL_DIR/turboget"
Icon=$INSTALL_DIR/resources/app/assets/icon.png
Terminal=false
Categories=Network;FileTransfer;
Keywords=download;downloader;descargas;video;yt-dlp;
StartupNotify=true
StartupWMClass=turboget
Actions=extension;

[Desktop Action extension]
Name=Abrir la carpeta de la extensión del navegador
Exec=xdg-open "$INSTALL_DIR/extension"
EOF
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database -q "$apps_dir" >/dev/null 2>&1 || true
  fi

  local desktop_dir=""
  if command -v xdg-user-dir >/dev/null 2>&1; then desktop_dir="$(xdg-user-dir DESKTOP 2>/dev/null || true)"; fi
  [ -n "$desktop_dir" ] || desktop_dir="$HOME/Desktop"
  if [ "$DESKTOP_SHORTCUT" != no ] && [ -d "$desktop_dir" ] && [ "$desktop_dir" != "$HOME" ]; then
    if ask "¿Crear un acceso directo en el escritorio?"; then
      cp -f "$apps_dir/turboget.desktop" "$desktop_dir/turboget.desktop"
      chmod +x "$desktop_dir/turboget.desktop"
      # GNOME only launches desktop files marked as trusted.
      if command -v gio >/dev/null 2>&1; then
        gio set "$desktop_dir/turboget.desktop" metadata::trusted true >/dev/null 2>&1 || true
      fi
    fi
  fi

  # --- Browser integration (native messaging host) ------------------------------------------
  local launcher="$INSTALL_DIR/native-host/turboget-host.sh" dir root browsers="" existed
  for dir in "${BROWSER_DIRS[@]}"; do
    root="$CONFIG_HOME/$dir"
    existed=0
    [ -d "$root" ] && existed=1
    # Google Chrome always gets one: Opera and browsers installed later read it too.
    if [ "$dir" != google-chrome ] && [ "$existed" = 0 ]; then continue; fi
    mkdir -p "$root/NativeMessagingHosts" 2>/dev/null || continue
    cat >"$root/NativeMessagingHosts/$HOST_NAME.json" <<EOF || continue
{
  "name": "$HOST_NAME",
  "description": "TurboGet High-Performance Download Manager Native Host",
  "path": "$launcher",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXTENSION_ID/"]
}
EOF
    [ "$existed" = 1 ] || continue # only list browsers that are really there
    case "$dir" in
      google-chrome) browsers+="Google Chrome, " ;;
      chromium) browsers+="Chromium, " ;;
      BraveSoftware/Brave-Browser) browsers+="Brave, " ;;
      microsoft-edge) browsers+="Microsoft Edge, " ;;
      vivaldi) browsers+="Vivaldi, " ;;
      opera) browsers+="Opera, " ;;
    esac
  done

  # Flatpak browsers cannot see ~/.local/share: give them read-only access to the extension
  # folder so "Load unpacked" works. Their sandbox cannot run the native host, so there the
  # extension talks to TurboGet over 127.0.0.1 while the app is open.
  local app flatpak_browsers=""
  if command -v flatpak >/dev/null 2>&1; then
    for app in "${FLATPAK_BROWSERS[@]}"; do
      flatpak info "$app" >/dev/null 2>&1 || continue
      flatpak override --user --filesystem="$INSTALL_DIR/extension:ro" "$app" >/dev/null 2>&1 || continue
      case "$app" in
        com.google.Chrome) flatpak_browsers+="Google Chrome, " ;;
        com.google.ChromeDev) flatpak_browsers+="Google Chrome Dev, " ;;
        com.brave.Browser) flatpak_browsers+="Brave, " ;;
        com.microsoft.Edge) flatpak_browsers+="Microsoft Edge, " ;;
        org.chromium.Chromium) flatpak_browsers+="Chromium, " ;;
        io.github.ungoogled_software.ungoogled_chromium) flatpak_browsers+="Ungoogled Chromium, " ;;
        com.vivaldi.Vivaldi) flatpak_browsers+="Vivaldi, " ;;
        com.opera.Opera) flatpak_browsers+="Opera, " ;;
      esac
    done
  fi

  # --- Done ---------------------------------------------------------------------------------
  local shown_dir="${INSTALL_DIR/#$HOME/\~}"
  printf '\n%s%s✔ TurboGet %s instalado en %s%s\n\n' "$C_GREEN" "$C_BOLD" "$VERSION" "$shown_dir" "$C_RESET"
  printf '  Ábrelo desde el menú de aplicaciones o con el comando: %sturboget%s\n' "$C_BOLD" "$C_RESET"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) printf '  (el comando estará disponible cuando vuelvas a iniciar sesión)\n' ;;
  esac
  printf '\n  %sFalta un paso: cargar la extensión en tu navegador%s (solo una vez)\n' "$C_BOLD" "$C_RESET"
  if [ -n "$browsers" ]; then printf '    Navegadores detectados: %s\n' "${browsers%, }"; fi
  if [ -n "$flatpak_browsers" ]; then printf '    Navegadores Flatpak detectados: %s\n' "${flatpak_browsers%, }"; fi
  if [ -z "$browsers$flatpak_browsers" ]; then
    printf '    %sNo se encontró ningún navegador compatible.%s Instala Chrome, Brave, Edge, Vivaldi,\n' "$C_YELLOW" "$C_RESET"
    printf '    Opera o Chromium (Firefox no es compatible) y vuelve a ejecutar este instalador.\n'
  fi
  printf '    1. Abre chrome://extensions (o brave://extensions, edge://extensions...)\n'
  printf '    2. Activa el "Modo de desarrollador"\n'
  printf '    3. Pulsa "Cargar descomprimida", pulsa Ctrl+L, pega esta ruta y acepta:\n'
  printf '       %s%s/extension%s\n' "$C_BOLD" "$INSTALL_DIR" "$C_RESET"
  if [ -n "$flatpak_browsers" ]; then
    printf '    %sNavegador Flatpak:%s ciérralo del todo y vuelve a abrirlo antes del paso 1 (acabo de\n' "$C_YELLOW" "$C_RESET"
    printf '    darle permiso para leer la extensión). La extensión solo funciona mientras TurboGet esté\n'
    printf '    abierto: actívalo en TurboGet > Opciones > "Iniciar TurboGet al iniciar sesión".\n'
  fi
  printf '\n  Para desinstalar: %s/uninstall.sh\n\n' "$shown_dir"

  if [ "$LAUNCH" != no ] && { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; }; then
    if ask "¿Abrir TurboGet ahora?"; then
      (cd "$HOME" && setsid "$INSTALL_DIR/turboget" >/dev/null 2>&1 </dev/null &)
    fi
  fi
  notify_gui "TurboGet $VERSION se ha instalado. Ábrelo desde el menú de aplicaciones."
}

main "$@"
exit $?
__TURBOGET_PAYLOAD_BELOW__
