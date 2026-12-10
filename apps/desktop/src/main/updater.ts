import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { compareVersions, downloadInstaller, fetchLatestRelease, RELEASES_PAGE, type ReleaseInfo } from './update-core.ts';

/**
 * Automatic updates from the GitHub releases.
 *
 * Windows (installed with the setup): a newer release is downloaded in the background, verified,
 * and installed silently into the same folder, then TurboGet opens again. It never interrupts:
 * it waits until no download is running and the main window is not in use (hidden in the tray or
 * minimized), or installs when TurboGet is closed. Linux: only tells that a new version exists.
 */
export interface UpdaterOptions {
  /** Downloads running or waiting to start: an update must not cut them. */
  activeDownloads: () => number;
  mainWindow: () => BrowserWindow | null;
  /** Closes TurboGet cleanly (downloads checkpoint their state) so the installer can replace it. */
  quitForUpdate: () => void;
  log: (msg: string) => void;
}

const FIRST_CHECK_MS = 45_000;
const CHECK_EVERY_MS = 4 * 60 * 60_000;
const IDLE_POLL_MS = 60_000;

type State =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'downloading'; version: string }
  | { kind: 'ready'; version: string; file: string }
  | { kind: 'installing'; version: string };

let opts: UpdaterOptions;
let state: State = { kind: 'idle' };
let idleTimer: NodeJS.Timeout | null = null;
let notifiedLinux = '';

function installDir(): string {
  return path.dirname(process.execPath);
}

/** Only a copy installed with our setup can update itself (not dev runs or loose folders). */
function canSelfInstall(): boolean {
  return process.platform === 'win32' && app.isPackaged && fs.existsSync(path.join(installDir(), 'unins000.exe'));
}

function updateDir(): string {
  return path.join(app.getPath('temp'), 'TurboGet-update');
}

export function setupUpdater(options: UpdaterOptions): void {
  opts = options;
  // Leftovers of an update that already ran.
  try {
    for (const f of fs.readdirSync(updateDir())) {
      if (!f.includes(`v${app.getVersion()}.`)) continue;
      fs.rmSync(path.join(updateDir(), f), { force: true });
    }
  } catch { /* no folder yet */ }

  ipcMain.handle('turboget:get-app-version', () => app.getVersion());
  ipcMain.handle('turboget:check-updates', () => checkNow(true));

  if (!app.isPackaged) return; // dev runs: manual check only
  setTimeout(() => void checkNow(false), FIRST_CHECK_MS).unref();
  setInterval(() => void checkNow(false), CHECK_EVERY_MS).unref();
}

export type CheckResult =
  | { status: 'latest'; version: string }
  | { status: 'ready'; version: string }
  | { status: 'available'; version: string; url: string }
  | { status: 'busy'; version?: string }
  | { status: 'error'; error: string };

/** One check: finds, downloads and schedules a newer version. `manual`: asked from the menu. */
export async function checkNow(manual: boolean): Promise<CheckResult> {
  if (state.kind === 'ready') {
    if (manual) void askInstallNow(state.version);
    return { status: 'ready', version: state.version };
  }
  if (state.kind !== 'idle') return { status: 'busy', version: 'version' in state ? state.version : undefined };

  state = { kind: 'checking' };
  let release: ReleaseInfo | null;
  try {
    release = await fetchLatestRelease();
  } catch (e) {
    state = { kind: 'idle' };
    opts.log(`Actualizador: no se pudo comprobar (${(e as Error).message})`);
    return { status: 'error', error: 'No se pudo comprobar si hay actualizaciones. Revisa tu conexión a Internet.' };
  }

  const current = app.getVersion();
  if (!release || compareVersions(release.version, current) <= 0) {
    state = { kind: 'idle' };
    return { status: 'latest', version: current };
  }

  if (!canSelfInstall()) {
    state = { kind: 'idle' };
    if (!manual && notifiedLinux !== release.version && Notification.isSupported()) {
      notifiedLinux = release.version;
      const n = new Notification({ title: `TurboGet ${release.version} disponible`, body: 'Haz clic para descargar la versión nueva.' });
      n.on('click', () => void shell.openExternal(release!.pageUrl || RELEASES_PAGE));
      n.show();
    }
    return { status: 'available', version: release.version, url: release.pageUrl || RELEASES_PAGE };
  }

  state = { kind: 'downloading', version: release.version };
  opts.log(`Actualizador: descargando TurboGet ${release.version}`);
  try {
    const file = await downloadInstaller(release, updateDir());
    state = { kind: 'ready', version: release.version, file };
    opts.log(`Actualizador: TurboGet ${release.version} listo para instalar`);
  } catch (e) {
    state = { kind: 'idle' };
    opts.log(`Actualizador: falló la descarga (${(e as Error).message})`);
    return { status: 'error', error: `No se pudo descargar TurboGet ${release.version}: ${(e as Error).message}` };
  }

  if (manual) void askInstallNow(release.version);
  else installWhenIdle();
  return { status: 'ready', version: release.version };
}

/** Main window out of the way and nothing downloading: the update will not bother anyone. */
function isIdle(): boolean {
  if (opts.activeDownloads() > 0) return false;
  const win = opts.mainWindow();
  return !win || win.isDestroyed() || !win.isVisible() || win.isMinimized();
}

function installWhenIdle(): void {
  if (idleTimer) return;
  const tick = () => {
    if (state.kind !== 'ready') {
      idleTimer = null;
      return;
    }
    if (isIdle()) {
      idleTimer = null;
      install(true);
      return;
    }
    idleTimer = setTimeout(tick, IDLE_POLL_MS);
    idleTimer.unref();
  };
  tick();
}

async function askInstallNow(version: string): Promise<void> {
  const win = opts.mainWindow();
  const busy = opts.activeDownloads();
  const detail = busy > 0
    ? `Hay ${busy} descarga(s) en curso: se pausarán sin perder lo descargado y podrás reanudarlas cuando TurboGet se abra de nuevo.`
    : 'TurboGet se cerrará unos segundos y se abrirá solo con la versión nueva.';
  const options = {
    type: 'info' as const,
    title: 'Actualización de TurboGet',
    message: `TurboGet ${version} está listo para instalarse.`,
    detail,
    buttons: ['Instalar ahora', 'Más tarde'],
    defaultId: 0,
    cancelId: 1,
  };
  const res = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  if (res.response === 0) install(true);
  else installWhenIdle();
}

/** Called while TurboGet is closing: a downloaded update is installed then (without reopening). */
export function installOnQuit(): void {
  if (state.kind === 'ready') install(false);
}

function install(relaunch: boolean): void {
  if (state.kind !== 'ready') return;
  const { version, file } = state;
  state = { kind: 'installing', version };
  opts.log(`Actualizador: instalando TurboGet ${version}${relaunch ? ' (se volverá a abrir)' : ''}`);

  if (relaunch && Notification.isSupported()) {
    new Notification({ title: 'Actualizando TurboGet', body: `Instalando la versión ${version}. Se abrirá sola en unos segundos.` }).show();
  }

  // Through "cmd /c start": the setup must not be a child of TurboGet.exe, because the setup
  // closes every TurboGet.exe with its process tree (taskkill /T) before replacing the files.
  const args = [
    'start', '""', `"${file}"`,
    '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART',
    `"/DIR=${installDir()}"`,
    ...(relaunch ? ['/RELAUNCH=1'] : []),
  ].join(' ');
  try {
    const child = spawn('cmd.exe', ['/d', '/c', args], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    child.unref();
  } catch (e) {
    state = { kind: 'ready', version, file };
    opts.log(`Actualizador: no se pudo lanzar el instalador (${(e as Error).message})`);
    return;
  }
  if (relaunch) opts.quitForUpdate();
}
