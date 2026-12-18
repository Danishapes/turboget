import { app, BrowserWindow, ipcMain, shell, dialog, clipboard, Notification, Tray, Menu, nativeImage } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DownloadEngine, DownloadTask, ensureDirSync, BatchUrlExpander, SiteGrabber, YtDlpAdapter, HttpClient, ftpProbe, setProxy, parseProxyUrl, detectSystemProxy } from '@turboget/engine';
import { registerNativeHost, writeLinuxNativeHost, isLinuxNativeHostRegistered } from '@turboget/native-host';
import { categoryOf, looksLikeDownloadUrl, sanitizeFilename, setCustomCategories } from '@turboget/shared';
import type { AddDownloadRequest, DownloadItem } from '@turboget/shared';
import { DesktopIpcServer } from './ipc-server.ts';
import { setupUpdater, installOnQuit } from './updater.ts';
import { setupProgressWindows, hasProgressWindow, focusProgressWindow, closeProgressWindow, forwardToProgressWindow } from './progress-windows.ts';
import { applyTheme, windowBackground } from './theme.ts';
import type { ThemeSetting } from './theme.ts';
import { runAfterDownloadCommand } from './after-download.ts';
import { CATEGORY_FOLDERS, folderForFile } from './category-folders.ts';
import type { CustomCategorySetting } from './category-folders.ts';
import { setupListIo } from './list-io.ts';
import { startActivity, stopActivity } from './activity.ts';
import { setupSiteLogins, siteLoginFor } from './site-logins.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AppSettings {
  saveDirectory: string;
  useCategoryFolders: boolean;
  defaultConnections: number;
  maxConcurrent: number;
  globalSpeedLimitBps: number;
  monitorClipboard: boolean;
  confirmExternal: boolean;
  showCompleteDialog: boolean;
  startWithWindows: boolean;
  closeToTray: boolean;
  theme: ThemeSetting;
  proxyMode: 'none' | 'system' | 'manual';
  proxyUrl: string;
  /** Max connections to one server across all downloads (0 = no cap). */
  maxConnectionsPerServer: number;
  soundOnComplete: boolean;
  runAfterDownload: boolean;
  /** Run on every finished file, e.g. an antivirus scan with %FILE%. */
  afterDownloadCommand: string;
  /** What to do when the file being saved already exists. */
  onDuplicate: 'rename' | 'overwrite';
  customCategories: CustomCategorySetting[];
  /** Keep the PC awake while something is downloading. */
  preventSleep: boolean;
  /** The beginner's tutorial was shown (it opens by itself until then). */
  tutorialSeen: boolean;
}

function getExtensionDirectory(): string {
  const candidates = [
    path.join(path.dirname(process.execPath), 'extension'),
    path.join((process as any).resourcesPath || '', 'extension'),
    path.join(app.getAppPath(), '..', '..', 'extension'),
    path.join(app.getAppPath(), '..', '..', 'apps', 'extension'),
    path.join(process.cwd(), 'apps', 'extension'),
    path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'TurboGet', 'extension'),
    'C:\\Program Files\\TurboGet\\extension',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(path.join(c, 'manifest.json'))) return c;
  }
  return path.join(process.cwd(), 'apps', 'extension');
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let engine: DownloadEngine | null = null;
let ipcServer: DesktopIpcServer | null = null;
let clipboardInterval: NodeJS.Timeout | null = null;
let lastClipboardText = '';
let isQuitting = false;
let settings: AppSettings;

function settingsFile(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings(): AppSettings {
  const defaults: AppSettings = {
    saveDirectory: app.getPath('downloads'),
    useCategoryFolders: true,
    defaultConnections: 8,
    maxConcurrent: 5,
    globalSpeedLimitBps: 0,
    monitorClipboard: true,
    confirmExternal: true,
    showCompleteDialog: true,
    startWithWindows: false,
    closeToTray: true,
    theme: 'light',
    proxyMode: 'system',
    proxyUrl: '',
    maxConnectionsPerServer: 16,
    soundOnComplete: true,
    runAfterDownload: false,
    afterDownloadCommand: '',
    onDuplicate: 'rename',
    customCategories: [],
    preventSleep: true,
    tutorialSeen: false,
  };
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf-8'));
    const merged: AppSettings = { ...defaults, ...saved };
    if (!Array.isArray(merged.customCategories)) merged.customCategories = [];
    return merged;
  } catch {
    return defaults;
  }
}

function applyProxy(): void {
  const cfg =
    settings.proxyMode === 'manual' ? parseProxyUrl(settings.proxyUrl)
    : settings.proxyMode === 'system' ? detectSystemProxy()
    : null;
  setProxy(cfg);
  writeLog(cfg ? `Proxy activo: ${cfg.host}:${cfg.port}` : 'Sin proxy');
}

/**
 * Linux install layout (scripts/package-linux.mjs): <dir>/turboget-bin is this executable,
 * <dir>/turboget the shell launcher, <dir>/native-host/turboget-host.sh the browser host.
 */
function installedLinuxHostLauncher(): string | null {
  if (process.platform !== 'linux' || !app.isPackaged) return null;
  const launcher = path.join(path.dirname(process.execPath), 'native-host', 'turboget-host.sh');
  return fs.existsSync(launcher) ? launcher : null;
}

/** Electron's setLoginItemSettings does nothing on Linux: use an XDG autostart entry. */
function setLinuxAutostart(enabled: boolean): void {
  const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart');
  const file = path.join(dir, 'turboget.desktop');
  try {
    if (!enabled) {
      fs.rmSync(file, { force: true });
      return;
    }
    const launcher = path.join(path.dirname(process.execPath), 'turboget');
    const exec = (fs.existsSync(launcher) ? launcher : process.execPath).replace(/(["`$\\])/g, '\\$1');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      file,
      [
        '[Desktop Entry]',
        'Type=Application',
        'Name=TurboGet',
        `Exec="${exec}" --hidden`,
        'Icon=turboget',
        'Terminal=false',
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n'),
      'utf-8'
    );
  } catch (e) {
    writeLog('Autostart failed: ' + (e as Error).message);
  }
}

function persistSettings(): void {
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), 'utf-8');
  } catch {}
}

function writeLog(msg: string): void {
  try {
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'turboget_app.log'),
      `[${new Date().toISOString()}] ${msg}\n`
    );
  } catch {}
}

function send(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
}

// Downloads captured before the window finished loading (e.g. the browser just launched
// TurboGet) are held until the renderer says it is listening.
let rendererReady = false;
const pendingRequests: AddDownloadRequest[] = [];

function sendDownloadRequest(request: AddDownloadRequest): void {
  if (rendererReady) send('turboget:new-download-request', request);
  else pendingRequests.push(request);
}

function showWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function iconPath(): string | undefined {
  return [
    path.join(__dirname, '../../assets/icon.png'),
    path.join(app.getAppPath(), 'assets/icon.png'),
    path.join(path.dirname(process.execPath), 'resources/app/assets/icon.png'),
  ].find((c) => fs.existsSync(c));
}

function createWindow(): BrowserWindow {
  const icon = iconPath();
  const win = new BrowserWindow({
    width: 1100,
    height: 680,
    minWidth: 820,
    minHeight: 480,
    backgroundColor: windowBackground(),
    title: 'TurboGet',
    icon: icon ? nativeImage.createFromPath(icon) : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.removeMenu();

  // Electron 35+ passes the details on the event object.
  win.webContents.on('console-message', (event: any) => {
    if (event.level === 'warning' || event.level === 'error') {
      writeLog(`[RENDERER ${event.level}] ${event.message} (${event.sourceId}:${event.lineNumber})`);
    }
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    writeLog(`[DID FAIL LOAD] code:${errorCode} desc:${errorDescription} url:${validatedURL}`);
  });

  const htmlPath = path.join(__dirname, '../renderer/index.html');
  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (fs.existsSync(htmlPath)) {
    win.loadFile(htmlPath);
  } else {
    win.loadURL('http://localhost:5173');
  }

  win.on('close', (event) => {
    if (!isQuitting && settings.closeToTray && tray) {
      event.preventDefault();
      win.hide();
    }
  });

  return win;
}

function setupTray(eng: DownloadEngine) {
  try {
    const icon = iconPath();
    if (!icon) return;
    // Linux panels draw tray icons at 22-32 px; a 16 px image would be upscaled and blurry.
    const traySize = process.platform === 'linux' ? 32 : 16;
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: traySize, height: traySize }));
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Mostrar TurboGet', click: showWindow },
        { type: 'separator' },
        {
          label: 'Añadir URL...',
          click: () => {
            showWindow();
            send('turboget:trigger-new-download');
          },
        },
        { label: 'Detener todas las descargas', click: () => void eng.pauseAll() },
        { type: 'separator' },
        {
          label: 'Límite de velocidad',
          submenu: [
            { label: 'Sin límite', click: () => eng.setGlobalSpeedLimit(0) },
            { label: '500 KB/s', click: () => eng.setGlobalSpeedLimit(500 * 1024) },
            { label: '1 MB/s', click: () => eng.setGlobalSpeedLimit(1024 * 1024) },
            { label: '2 MB/s', click: () => eng.setGlobalSpeedLimit(2 * 1024 * 1024) },
            { label: '5 MB/s', click: () => eng.setGlobalSpeedLimit(5 * 1024 * 1024) },
          ],
        },
        { type: 'separator' },
        {
          label: 'Salir',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ])
    );
    tray.setToolTip('TurboGet');
    tray.on('click', showWindow);
  } catch (e) {
    writeLog('Tray failed: ' + (e as Error).message);
  }
}

function startClipboardMonitor() {
  clipboardInterval = setInterval(() => {
    if (!settings.monitorClipboard) return;
    try {
      const text = clipboard.readText().trim();
      if (text && text !== lastClipboardText) {
        lastClipboardText = text;
        if (!text.includes('\n') && looksLikeDownloadUrl(text)) {
          send('turboget:clipboard-url', text);
        }
      }
    } catch {}
  }, 1000);
}

function guessFilename(url: string): string | undefined {
  try {
    const base = new URL(url).pathname.split('/').pop() ?? '';
    if (!base) return undefined;
    return sanitizeFilename(decodeURIComponent(base));
  } catch {
    return undefined;
  }
}

function folderFor(filename: string | undefined): string {
  return folderForFile(settings.saveDirectory, settings.useCategoryFolders, filename);
}

function newId(): string {
  return `dl-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
}

function addDownloadFromRequest(eng: DownloadEngine, request: AddDownloadRequest): DownloadItem {
  // The URL-derived name only picks the folder; the real name comes from the server (Content-Disposition).
  // Videos from YouTube & co. (or any request with a quality preset) belong in the Video folder.
  const isVideo = Boolean(request.format && request.format !== 'audio' && request.format !== 'mp3') || DownloadTask.isMediaPlatformUrl(request.url);
  const isAudio = request.format === 'audio' || request.format === 'mp3';
  const guessed = request.filename || (isVideo ? 'video.mp4' : isAudio ? 'audio.mp3' : guessFilename(request.url));
  const task = eng.addDownload({
    ...request,
    id: newId(),
    filename: request.filename,
    savePath: request.savePath || folderFor(guessed),
    categoryId: guessed ? categoryOf(guessed).id : request.categoryId,
    connectionsLimit: request.connectionsLimit ?? settings.defaultConnections,
    onDuplicate: request.onDuplicate ?? settings.onDuplicate,
  });
  return { ...task.toJSON(), queueId: eng.queueManager.getTaskQueue(task.id) };
}

/** Download handed over by the browser extension. Like classic download managers, a confirmation dialog is shown first. */
function handleExternalDownload(eng: DownloadEngine, data: any): { success: boolean; id?: string; error?: string } {
  const url = data.url || data.link;
  if (!url) return { success: false, error: 'URL is required' };

  const headers: Record<string, string> = { ...(data.headers || {}) };
  const has = (n: string) => Object.keys(headers).some((k) => k.toLowerCase() === n);
  const referrer = data.referrer || data.referer;
  if (referrer && !has('referer')) headers['Referer'] = referrer;
  if (data.cookies && !has('cookie')) headers['Cookie'] = data.cookies;
  if (data.userAgent && !has('user-agent')) headers['User-Agent'] = data.userAgent;

  const request: AddDownloadRequest = {
    url,
    filename: data.filename || data.suggestedFilename,
    headers,
    format: data.format,
    connectionsLimit: data.connections,
  };

  if (settings.confirmExternal && !request.format) {
    showWindow();
    sendDownloadRequest(request);
    return { success: true };
  }
  const item = addDownloadFromRequest(eng, request);
  showWindow();
  return { success: true, id: item.id };
}

function setupEngine(): DownloadEngine {
  const tempDir = path.join(app.getPath('userData'), 'temp_downloads');
  fs.mkdirSync(tempDir, { recursive: true });
  ensureDirSync(settings.saveDirectory);

  const eng = new DownloadEngine({
    defaultSaveDirectory: settings.saveDirectory,
    tempDirectory: tempDir,
    defaultConnections: settings.defaultConnections,
    globalSpeedLimitBps: settings.globalSpeedLimitBps,
    maxConcurrentDownloads: settings.maxConcurrent,
    maxConnectionsPerServer: settings.maxConnectionsPerServer,
    storePath: path.join(app.getPath('userData'), 'downloads.json'),
    // Opciones > Inicios de sesión: used when the download has no credentials of its own.
    authProvider: (url) => siteLoginFor(url),
  });

  eng.on('task_added', (item: DownloadItem) => send('turboget:task-added', item));
  eng.on('task_progress', (item: DownloadItem) => {
    send('turboget:progress', item);
    forwardToProgressWindow('turboget:progress', item.id, item);
  });
  eng.on('task_status_changed', (data: { id: string; status: string; item: DownloadItem }) => {
    send('turboget:status-changed', data);
    forwardToProgressWindow('turboget:status-changed', data.id, data);
  });

  eng.on('task_completed', (data: { id: string; savePath: string; item: DownloadItem }) => {
    // A download with its own progress window shows the result there, not in the main window.
    const inWindow = hasProgressWindow(data.id);
    send('turboget:completed', { ...data, inWindow });
    forwardToProgressWindow('turboget:completed', data.id, { ...data, inWindow });
    if (settings.runAfterDownload) void runAfterDownloadCommand(settings.afterDownloadCommand, data.savePath, writeLog);
    const hidden = !mainWindow || !mainWindow.isVisible() || mainWindow.isMinimized() || !mainWindow.isFocused();
    if (hidden && Notification.isSupported()) {
      const n = new Notification({ title: 'Descarga completada', body: path.basename(data.savePath) });
      n.on('click', () => {
        if (focusProgressWindow(data.id)) return;
        if (settings.showCompleteDialog) showWindow();
        else shell.showItemInFolder(data.savePath);
      });
      n.show();
    }
  });

  eng.on('task_error', (data: { id: string; error: string }) => {
    send('turboget:error', data);
    if (Notification.isSupported() && (!mainWindow || !mainWindow.isFocused())) {
      new Notification({ title: 'Error de descarga', body: data.error }).show();
    }
  });

  eng.on('global_speed_limit_changed', (bps: number) => {
    settings.globalSpeedLimitBps = bps;
    persistSettings();
    send('turboget:speed-limit-changed', bps);
  });

  eng.on('power_action_executed', () => {});

  return eng;
}

function applySettings(eng: DownloadEngine, next: Partial<AppSettings>) {
  settings = { ...settings, ...next };
  if (next.saveDirectory) ensureDirSync(settings.saveDirectory);
  eng.defaultConnections = settings.defaultConnections;
  eng.maxConcurrentDownloads = Math.max(1, settings.maxConcurrent);
  eng.options.defaultSaveDirectory = settings.saveDirectory;
  if (next.globalSpeedLimitBps !== undefined) eng.setGlobalSpeedLimit(settings.globalSpeedLimitBps);
  eng.setMaxConnectionsPerServer(settings.maxConnectionsPerServer);
  if (next.theme !== undefined) applyTheme(settings.theme);
  if (next.customCategories !== undefined) setCustomCategories(settings.customCategories);
  if (next.startWithWindows !== undefined && app.isPackaged) {
    if (process.platform === 'linux') setLinuxAutostart(settings.startWithWindows);
    else app.setLoginItemSettings({ openAtLogin: settings.startWithWindows, args: ['--hidden'] });
  }
  if (next.proxyMode !== undefined || next.proxyUrl !== undefined) applyProxy();
  persistSettings();
  eng.processQueue();
}

// ---------------------------------------------------------------------------
// yt-dlp auto-update. YouTube & co. change every few weeks; an outdated yt-dlp then fails with
// "Requested format is not available". Like a download manager updating its video module, check once a day.
// ---------------------------------------------------------------------------
const YTDLP_CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
let ytDlpUpdating: Promise<{ updated: boolean; version: string } | null> | null = null;

function ytDlpStampPath(): string {
  return path.join(app.getPath('userData'), 'ytdlp-update.json');
}

function updateYtDlp(): Promise<{ updated: boolean; version: string } | null> {
  if (!ytDlpUpdating) {
    ytDlpUpdating = YtDlpAdapter.selfUpdate()
      .then((res) => {
        writeLog(res ? `yt-dlp ${res.updated ? 'actualizado a' : 'al día:'} ${res.version}` : 'yt-dlp: no se pudo comprobar la actualización');
        if (res) {
          try {
            fs.writeFileSync(ytDlpStampPath(), JSON.stringify({ checkedAt: Date.now(), version: res.version }));
          } catch {}
        }
        return res;
      })
      .finally(() => {
        ytDlpUpdating = null;
      });
  }
  return ytDlpUpdating;
}

function updateYtDlpIfDue(eng: DownloadEngine): void {
  let last = 0;
  try {
    last = JSON.parse(fs.readFileSync(ytDlpStampPath(), 'utf-8')).checkedAt ?? 0;
  } catch {}
  if (Date.now() - last < YTDLP_CHECK_EVERY_MS) return;
  // Never swap the executable while a video is being downloaded with it.
  if (eng.getAllTasks().some((t) => t.isStreaming && t.status === 'downloading')) return;
  void updateYtDlp();
}

function setupIpcHandlers(eng: DownloadEngine) {
  ipcMain.handle('turboget:get-downloads', () => eng.getAllTasks());

  ipcMain.handle('turboget:get-playlist', (_e, url: string) => YtDlpAdapter.getPlaylistInfo(url));
  ipcMain.handle('turboget:update-ytdlp', () => updateYtDlp());

  ipcMain.handle('turboget:add-download', (_e, request: AddDownloadRequest) =>
    addDownloadFromRequest(eng, request)
  );

  ipcMain.handle('turboget:probe-url', async (_e, url: string, opts?: { headers?: Record<string, string>; auth?: any }) => {
    try {
      if (/^ftp:/i.test(url)) {
        const f = await ftpProbe(url, { auth: opts?.auth, timeoutMs: 12000 });
        return { ok: true as const, filename: f.filename, totalBytes: f.totalBytes, acceptRanges: f.acceptRanges, mimeType: undefined, finalUrl: url, isHtml: false };
      }
      const res = await HttpClient.probe(url, { headers: opts?.headers, auth: opts?.auth, timeoutMs: 12000 });
      return {
        ok: true as const,
        filename: res.filename,
        totalBytes: res.totalBytes,
        acceptRanges: res.acceptRanges,
        mimeType: res.mimeType,
        finalUrl: res.finalUrl,
        isHtml: Boolean(res.isHtml),
      };
    } catch (err: any) {
      return { ok: false as const, error: err?.message ?? String(err) };
    }
  });

  ipcMain.handle('turboget:pause-download', (_e, id: string) => eng.pauseDownload(id));
  ipcMain.handle('turboget:pause-all', () => eng.pauseAll());
  ipcMain.handle('turboget:resume-download', (_e, id: string) => {
    // Do not block the renderer until the whole download finishes.
    void eng.resumeDownload(id);
  });
  ipcMain.handle('turboget:redownload', (_e, id: string) => eng.redownload(id));
  ipcMain.handle('turboget:cancel-download', (_e, id: string, deleteTemp?: boolean) =>
    eng.cancelDownload(id, deleteTemp)
  );
  ipcMain.handle('turboget:update-download', (_e, id: string, changes: any) => eng.updateDownload(id, changes));

  ipcMain.handle('turboget:delete-download', async (_e, id: string, deleteFile?: boolean) => {
    const task = eng.getTask(id);
    const finalPath = task?.savePath;
    const wasCompleted = task?.status === 'completed';
    closeProgressWindow(id);
    const removed = eng.cancelDownload(id, true); // leaves the list at once, then closes connections
    send('turboget:task-removed', id);
    await removed;
    if (deleteFile && wasCompleted && finalPath) {
      await shell.trashItem(finalPath).catch(() => fs.promises.unlink(finalPath).catch(() => {}));
    }
  });

  ipcMain.handle('turboget:open-file', async (_e, filePath: string) => {
    if (!fs.existsSync(filePath)) return false;
    return (await shell.openPath(filePath)) === '';
  });
  ipcMain.handle('turboget:open-folder', (_e, filePath: string) => {
    if (fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    const dir = path.dirname(filePath);
    if (fs.existsSync(dir)) {
      void shell.openPath(dir);
      return true;
    }
    return false;
  });
  ipcMain.handle('turboget:file-exists', (_e, filePath: string) => fs.existsSync(filePath));
  ipcMain.handle('turboget:copy-clipboard', (_e, text: string) => clipboard.writeText(text));
  ipcMain.handle('turboget:read-clipboard', () => clipboard.readText());
  ipcMain.handle('turboget:refresh-address', (_e, id: string, newUrl: string) =>
    eng.refreshDownloadAddress(id, newUrl)
  );
  ipcMain.handle('turboget:set-speed-limit', (_e, bps: number) => eng.setGlobalSpeedLimit(bps));

  ipcMain.handle('turboget:select-directory', async (_e, defaultPath?: string) => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('turboget:get-category-folder', (_e, filename: string) => folderFor(filename));

  ipcMain.handle('turboget:get-settings', () => ({
    ...settings,
    globalSpeedLimitBps: eng.getGlobalSpeedLimit(),
    categoryFolders: CATEGORY_FOLDERS,
  }));
  ipcMain.handle('turboget:save-settings', (_e, next: Partial<AppSettings>) => {
    applySettings(eng, next);
    return true;
  });

  // Queues & scheduler
  ipcMain.handle('turboget:get-queues', () => eng.getQueues());
  ipcMain.handle('turboget:create-queue', (_e, queue: any) => eng.createQueue(queue));
  ipcMain.handle('turboget:update-queue', (_e, queueId: string, updates: any) => eng.updateQueue(queueId, updates));
  ipcMain.handle('turboget:delete-queue', (_e, queueId: string) => eng.deleteQueue(queueId));
  ipcMain.handle('turboget:start-queue', (_e, queueId: string) => eng.startQueue(queueId));
  ipcMain.handle('turboget:pause-queue', (_e, queueId: string) => eng.pauseQueue(queueId));
  ipcMain.handle('turboget:move-task-in-queue', (_e, queueId: string, taskId: string, direction: any) =>
    eng.moveTaskInQueue(queueId, taskId, direction)
  );
  ipcMain.handle('turboget:assign-task-to-queue', (_e, taskId: string, queueId: string, index?: number) =>
    eng.assignTaskToQueue(taskId, queueId, index)
  );

  // Batch & site grabber
  // The second argument is the safety cap on generated URLs (1000 by default).
  ipcMain.handle('turboget:batch-expand', (_e, pattern: string) => BatchUrlExpander.expand(pattern));
  ipcMain.handle('turboget:batch-add', (_e, items: Array<AddDownloadRequest & { saveDirectory?: string; connections?: number }>, queueId?: string) => {
    let count = 0;
    for (const { saveDirectory, connections, ...req } of items) {
      const request: AddDownloadRequest = {
        ...req,
        savePath: req.savePath || saveDirectory || undefined,
        connectionsLimit: req.connectionsLimit ?? connections,
        queueId: queueId ?? req.queueId,
      };
      try {
        addDownloadFromRequest(eng, request);
        count++;
      } catch (e) {
        // An imported list may name a folder (or drive) this PC does not have: use the usual one.
        if (!request.savePath) {
          writeLog(`No se pudo añadir ${request.url}: ${(e as Error).message}`);
          continue;
        }
        try {
          addDownloadFromRequest(eng, { ...request, savePath: undefined });
          count++;
        } catch (e2) {
          writeLog(`No se pudo añadir ${request.url}: ${(e2 as Error).message}`);
        }
      }
    }
    return count;
  });
  ipcMain.handle(
    'turboget:site-grab',
    async (_e, options: { startUrl: string; maxDepth: number; allowedExtensions: string[]; sameDomainOnly: boolean }) =>
      new SiteGrabber(options).crawl()
  );

  // Browser extension & media
  ipcMain.handle('turboget:get-extension-info', () => {
    let isRegistered = false;
    if (process.platform === 'win32') {
      try {
        execSync('reg query "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.turboget.downloader"', {
          stdio: 'ignore',
        });
        isRegistered = true;
      } catch {}
    } else if (process.platform === 'linux') {
      isRegistered = isLinuxNativeHostRegistered();
    }
    return {
      extensionPath: getExtensionDirectory(),
      nativeHostInstalled: isRegistered,
      wsPort: ipcServer?.bridgePort ?? 0,
      platform: process.platform,
    };
  });
  // Tutorial: has the browser extension reached TurboGet yet?
  ipcMain.handle('turboget:extension-status', () => ({ lastContact: ipcServer?.lastExtensionContact ?? 0, now: Date.now() }));
  ipcMain.handle('turboget:register-native-host', () => {
    try {
      // Linux install: write the browsers' host manifests (absolute path to the shipped launcher).
      const linuxHost = installedLinuxHostLauncher();
      if (linuxHost) {
        const written = writeLinuxNativeHost(linuxHost);
        return written.length
          ? { success: true, manifestPath: written[0] }
          : { success: false, error: 'No se pudo escribir en ~/.config/<navegador>/NativeMessagingHosts' };
      }
      // Installed app: the installer ships a ready host next to TurboGet.exe; just point the browsers at it.
      const installed = path.join(path.dirname(process.execPath), 'native-host', 'com.turboget.downloader.json');
      if (app.isPackaged && fs.existsSync(installed) && process.platform === 'win32') {
        for (const key of [
          'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.turboget.downloader',
          'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.turboget.downloader',
          'HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\com.turboget.downloader',
          'HKCU\\Software\\Opera Software\\Opera Stable\\NativeMessagingHosts\\com.turboget.downloader',
        ]) {
          try {
            execSync(`reg add "${key}" /ve /t REG_SZ /d "${installed}" /f`, { stdio: 'ignore' });
          } catch {}
        }
        return { success: true, manifestPath: installed };
      }
      // Development: run the built host script with this executable in Node mode.
      const devHost = path.join(app.getAppPath(), '..', '..', 'packages', 'native-host', 'dist', 'host.mjs');
      const res = registerNativeHost([], fs.existsSync(devHost) ? devHost : undefined);
      return { success: true, manifestPath: res.manifestPath };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });
  ipcMain.handle('turboget:open-extension-folder', async () => {
    const extDir = getExtensionDirectory();
    if (!fs.existsSync(extDir)) return false;
    await shell.openPath(extDir);
    return true;
  });
  ipcMain.handle('turboget:get-media-info', (_e, url: string) => YtDlpAdapter.getVideoInfo(url));
  ipcMain.handle('turboget:open-external', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) return shell.openExternal(url);
  });
  ipcMain.handle('turboget:renderer-ready', () => {
    rendererReady = true;
    for (const req of pendingRequests.splice(0)) send('turboget:new-download-request', req);
  });
  ipcMain.handle('turboget:quit', () => {
    isQuitting = true;
    app.quit();
  });
}

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());

  app.whenReady().then(async () => {
    settings = loadSettings();
    applyTheme(settings.theme);
    setCustomCategories(settings.customCategories);
    applyProxy();
    setupSiteLogins(app.getPath('userData'), writeLog);
    // Linux: keep every browser's host manifest pointing at this install, so browsers
    // installed after TurboGet (or a moved install folder) work without re-registering.
    const linuxHost = installedLinuxHostLauncher();
    if (linuxHost) {
      try {
        writeLinuxNativeHost(linuxHost);
      } catch (e) {
        writeLog('Native host refresh failed: ' + (e as Error).message);
      }
    }
    Menu.setApplicationMenu(null);
    mainWindow = createWindow();
    const icon = iconPath();
    setupProgressWindows({
      preloadPath: path.join(__dirname, '../preload/index.cjs'),
      htmlPath: path.join(__dirname, '../renderer/index.html'),
      devServerUrl: process.env.VITE_DEV_SERVER_URL,
      iconPath: icon,
      log: writeLog,
    });
    engine = setupEngine();
    setupUpdater({
      activeDownloads: () => (engine ? engine.getAllTasks().filter((d) => d.status === 'downloading').length : 0),
      mainWindow: () => mainWindow,
      quitForUpdate: () => {
        isQuitting = true;
        app.quit();
      },
      log: writeLog,
    });
    setupIpcHandlers(engine);
    const listEngine = engine;
    setupListIo({
      downloads: () => listEngine.getAllTasks(),
      appVersion: app.getVersion(),
      log: writeLog,
    });
    setupTray(engine);
    startActivity({
      downloads: () => (engine ? engine.getAllTasks() : []),
      mainWindow: () => mainWindow,
      tray: () => tray,
      preventSleep: () => settings.preventSleep,
    });
    startClipboardMonitor();

    if (process.argv.includes('--hidden') && tray) mainWindow.hide();

    writeLog('Starting IPC Server & WebSocket Bridge...');
    ipcServer = new DesktopIpcServer(engine, () => mainWindow, (data) => handleExternalDownload(engine!, data));
    await ipcServer.start().catch((err) => {
      writeLog('Failed to start IPC Server: ' + (err?.message || err));
    });

    // Check for a newer yt-dlp shortly after start (not during it) and then every few hours.
    const eng = engine!;
    setTimeout(() => updateYtDlpIfDue(eng), 20_000);
    setInterval(() => updateYtDlpIfDue(eng), 3 * 60 * 60 * 1000).unref();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
      else showWindow();
    });
  });
}

app.on('before-quit', (event) => {
  if (isQuitting && !engine) return;
  isQuitting = true;
  installOnQuit(); // an update downloaded earlier is installed as TurboGet closes
  if (clipboardInterval) clearInterval(clipboardInterval);
  stopActivity();
  if (engine) {
    // Let running downloads checkpoint their progress before the process exits.
    event.preventDefault();
    const eng = engine;
    engine = null;
    Promise.allSettled([eng.destroy(), ipcServer?.stop()]).finally(() => app.exit(0));
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !tray) app.quit();
});
