import { BrowserWindow, Tray, powerSaveBlocker } from 'electron';
import type { DownloadItem } from '@turboget/shared';

/**
 * What the system shows while TurboGet works: overall progress on the taskbar button,
 * speed in the tray tooltip, and (optionally) keeping the PC from going to sleep while
 * something is downloading. Refreshed once a second.
 */
export interface ActivityOptions {
  downloads: () => DownloadItem[];
  mainWindow: () => BrowserWindow | null;
  tray: () => Tray | null;
  preventSleep: () => boolean;
}

let blockerId: number | null = null;
let timer: NodeJS.Timeout | null = null;

function speedText(bps: number): string {
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${Math.round(bps / 1024)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

export function summarize(items: DownloadItem[]): { active: number; speed: number; fraction: number | null } {
  const active = items.filter((d) => d.status === 'downloading');
  const speed = active.reduce((sum, d) => sum + (d.speedBps ?? 0), 0);
  const sized = active.filter((d) => d.totalBytes > 0);
  const total = sized.reduce((s, d) => s + d.totalBytes, 0);
  const done = sized.reduce((s, d) => s + Math.min(d.downloadedBytes, d.totalBytes), 0);
  return { active: active.length, speed, fraction: total > 0 ? done / total : active.length ? null : -1 };
}

function setSleepBlock(on: boolean): void {
  if (on && blockerId === null) {
    blockerId = powerSaveBlocker.start('prevent-app-suspension');
  } else if (!on && blockerId !== null) {
    if (powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
}

function refresh(opts: ActivityOptions): void {
  const { active, speed, fraction } = summarize(opts.downloads());
  const win = opts.mainWindow();
  if (win && !win.isDestroyed()) {
    // null fraction: running but no size known yet -> indeterminate bar.
    if (fraction === null) win.setProgressBar(2, { mode: 'indeterminate' });
    else win.setProgressBar(fraction);
  }
  const tray = opts.tray();
  if (tray && !tray.isDestroyed()) {
    tray.setToolTip(active ? `TurboGet: ${active} ${active === 1 ? 'descarga' : 'descargas'} · ${speedText(speed)}` : 'TurboGet');
  }
  setSleepBlock(active > 0 && opts.preventSleep());
}

export function startActivity(opts: ActivityOptions): void {
  stopActivity();
  timer = setInterval(() => refresh(opts), 1000);
  timer.unref();
}

export function stopActivity(): void {
  if (timer) clearInterval(timer);
  timer = null;
  setSleepBlock(false);
}
