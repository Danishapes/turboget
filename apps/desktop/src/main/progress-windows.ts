import { BrowserWindow, ipcMain, nativeImage, screen } from 'electron';
import * as fs from 'node:fs';
import { windowBackground } from './theme.ts';

/**
 * One real window per download (like a classic download manager): each can be minimized,
 * moved or left open on its own, and the main window stays usable behind them.
 * The window loads the same renderer with "#progress=<id>".
 */
export interface ProgressWindowOptions {
  preloadPath: string;
  htmlPath: string;
  devServerUrl?: string;
  iconPath?: string;
  log: (msg: string) => void;
}

const WIDTH = 580;
const START_HEIGHT = 470;
const CASCADE = 28;

const windows = new Map<string, BrowserWindow>();
let options: ProgressWindowOptions | null = null;

export function setupProgressWindows(opts: ProgressWindowOptions): void {
  options = opts;
  ipcMain.handle('turboget:open-progress-window', (_e, id: string) => openProgressWindow(id));
  // The page knows how tall its content is (details shown or hidden, number of connections).
  ipcMain.handle('turboget:fit-progress-window', (e, height: number) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed() || !isProgressWindow(win)) return;
    const [w, h] = win.getContentSize();
    const next = Math.max(180, Math.min(900, Math.ceil(height)));
    if (next !== h) win.setContentSize(w, next);
  });
}

function isProgressWindow(win: BrowserWindow): boolean {
  for (const w of windows.values()) if (w === win) return true;
  return false;
}

function live(id: string): BrowserWindow | null {
  const win = windows.get(id);
  return win && !win.isDestroyed() ? win : null;
}

/** Next to the last progress window, so several downloads do not stack exactly on top. */
function nextPosition(): { x: number; y: number } | undefined {
  const others = Array.from(windows.values()).filter((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized());
  const last = others[others.length - 1];
  if (!last) return undefined; // first one: centered
  const [lx, ly] = last.getPosition();
  const area = screen.getDisplayNearestPoint({ x: lx, y: ly }).workArea;
  let x = lx + CASCADE;
  let y = ly + CASCADE;
  if (x + WIDTH > area.x + area.width || y + START_HEIGHT > area.y + area.height) {
    x = area.x + 40;
    y = area.y + 40;
  }
  return { x, y };
}

export function openProgressWindow(id: string): void {
  if (!options || !id) return;
  const existing = live(id);
  if (existing) {
    focusWindow(existing);
    return;
  }

  const pos = nextPosition();
  const win = new BrowserWindow({
    width: WIDTH,
    height: START_HEIGHT,
    useContentSize: true,
    ...(pos ?? { center: true }),
    resizable: false,
    maximizable: false,
    minimizable: true,
    fullscreenable: false,
    show: false,
    title: 'TurboGet',
    backgroundColor: windowBackground(),
    icon: options.iconPath ? nativeImage.createFromPath(options.iconPath) : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.removeMenu();
  windows.set(id, win);
  win.on('closed', () => {
    if (windows.get(id) === win) windows.delete(id);
  });
  win.once('ready-to-show', () => win.show());

  const log = options.log;
  win.webContents.on('console-message', (event: any) => {
    if (event.level === 'warning' || event.level === 'error') {
      log(`[PROGRESS ${event.level}] ${event.message} (${event.sourceId}:${event.lineNumber})`);
    }
  });

  const hash = 'progress=' + encodeURIComponent(id);
  if (options.devServerUrl) {
    void win.loadURL(`${options.devServerUrl}#${hash}`);
  } else if (fs.existsSync(options.htmlPath)) {
    void win.loadFile(options.htmlPath, { hash });
  } else {
    void win.loadURL(`http://localhost:5173#${hash}`);
  }
}

function focusWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export function hasProgressWindow(id: string): boolean {
  return live(id) !== null;
}

export function focusProgressWindow(id: string): boolean {
  const win = live(id);
  if (!win) return false;
  focusWindow(win);
  return true;
}

export function closeProgressWindow(id: string): void {
  live(id)?.close();
}

/** Progress/status/completion of one download goes to that download's window too. */
export function forwardToProgressWindow(channel: string, id: string, payload: unknown): void {
  live(id)?.webContents.send(channel, payload);
}
