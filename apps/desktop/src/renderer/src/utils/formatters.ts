import type { DownloadItem } from '@turboget/shared';
export { categoryOf } from '@turboget/shared';

export function formatBytes(bytes: number, decimals = 2): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : decimals)} ${sizes[i]}`;
}

export function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '';
  return `${formatBytes(bps)}/s`;
}

/** "1 h 05 min", "3 min 12 s", "45 s". */
export function formatEta(seconds: number): string {
  if (!seconds || seconds <= 0 || !isFinite(seconds)) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, '0')} s`;
  return `${s} s`;
}

export function formatDate(timestamp?: number): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())} ${d.toLocaleString('es-ES', { month: 'short' })} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function percentOf(item: Pick<DownloadItem, 'totalBytes' | 'downloadedBytes' | 'status'>): number {
  if (item.status === 'completed') return 100;
  if (!item.totalBytes || item.totalBytes <= 0) return 0;
  return Math.min(100, (item.downloadedBytes / item.totalBytes) * 100);
}

export function statusLabel(item: DownloadItem): string {
  const pct = percentOf(item);
  switch (item.status) {
    case 'completed':
      return 'Completado';
    case 'downloading':
      if (item.downloadedBytes <= 0) return 'Conectando...';
      return item.totalBytes > 0 ? `${pct.toFixed(2)}%` : formatBytes(item.downloadedBytes);
    case 'paused':
      return item.downloadedBytes > 0 && item.totalBytes > 0 ? `${pct.toFixed(2)}% (detenida)` : 'Detenida';
    case 'queued':
      return 'En cola';
    case 'error':
      return 'Error';
    case 'canceled':
      return 'Cancelada';
  }
}

export function isUnfinished(item: DownloadItem): boolean {
  return item.status !== 'completed';
}

export const MEDIA_HOSTS = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|twitter\.com|x\.com|instagram\.com|facebook\.com|fb\.watch|twitch\.tv|dailymotion\.com|soundcloud\.com|bilibili\.com)$/i;

export function isMediaPlatform(url: string): boolean {
  try {
    return MEDIA_HOSTS.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Formats offered for videos (YouTube & co.). Values are understood by the engine's yt-dlp adapter. */
export const MEDIA_FORMATS: { value: string; label: string }[] = [
  { value: 'best', label: 'Vídeo — mejor calidad' },
  { value: '1080p', label: 'Vídeo — 1080p' },
  { value: '720p', label: 'Vídeo — 720p' },
  { value: '480p', label: 'Vídeo — 480p' },
  { value: '360p', label: 'Vídeo — 360p' },
  { value: 'audio', label: 'Solo audio (MP3)' },
];

export const isAudioFormat = (format?: string) => format === 'audio' || format === 'mp3';

/** True for links that point at a whole list (keep in sync with the engine's isPlaylistUrl). */
export function isPlaylistUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) {
      const list = u.searchParams.get('list');
      return Boolean(list) && !/^(RD|UL|LL)/.test(list!);
    }
    if (/(^|\.)soundcloud\.com$/.test(host)) return u.pathname.includes('/sets/');
    return false;
  } catch {
    return false;
  }
}

/** "watch?v=X&list=Y" is one video inside a list; "playlist?list=Y" is only the list. */
export function hasSingleVideo(url: string): boolean {
  try {
    const u = new URL(url);
    return Boolean(u.searchParams.get('v')) || u.hostname.toLowerCase().endsWith('youtu.be');
  } catch {
    return false;
  }
}

/** File name without extension, yt-dlp part suffix (".f251") or quality tag (" [1080p]"). */
export function mediaBaseName(filename: string): string {
  return filename
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\.f\d+(-\d+)?$/i, '')
    .replace(/\s*\[(mp3|audio|best|\d{3,4}p)\]$/i, '')
    .trim();
}

export function looksLikeUrl(text: string): boolean {
  return /^(https?|ftp):\/\/\S+$/i.test(text.trim());
}
