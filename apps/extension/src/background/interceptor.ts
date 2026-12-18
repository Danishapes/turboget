import { NativeMessagingClient } from './native-client.ts';
import { tgLog } from './log.ts';

/** Content types that mean "this is a file to save", for URLs without a usable extension. */
const DOWNLOADABLE_MIME = [
  'application/octet-stream',
  'application/x-msdownload',
  'application/vnd.microsoft.portable-executable',
  'application/x-msi',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/vnd.rar',
  'application/x-7z-compressed',
  'application/gzip',
  'application/x-tar',
  'application/x-iso9660-image',
  'application/vnd.android.package-archive',
  'application/pdf',
  'video/',
  'audio/',
];

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? '';
}

export class DownloadInterceptor {
  public isEnabled = true;
  public interceptedExtensions: string[] = [
    'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso', 'img', 'dmg', 'cab',
    'exe', 'msi', 'msix', 'appx', 'apk', 'xapk', 'deb', 'rpm', 'appimage', 'jar',
    'mp4', 'mkv', 'avi', 'mov', 'webm', 'flv', 'wmv', 'm4v', 'mpg', 'mpeg', '3gp', 'ts',
    'mp3', 'flac', 'wav', 'aac', 'm4a', 'ogg', 'opus', 'wma',
    'pdf', 'epub', 'mobi', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
    'bin',
  ];
  public excludedDomains: string[] = [];
  /** Smaller downloads stay in the browser (0 = take any size). */
  public minSizeKb = 0;
  /** Alt+click on a link: the next download (within a few seconds) stays in the browser. */
  private skipUntil = 0;
  private readonly nativeClient: NativeMessagingClient;

  constructor(nativeClient: NativeMessagingClient) {
    this.nativeClient = nativeClient;
    this.loadSettings();
    chrome.storage.onChanged.addListener(() => this.loadSettings());
    this.registerDownloadListener();
  }

  private loadSettings(): void {
    chrome.storage.sync.get(['turboget_enabled', 'turboget_extensions', 'turboget_excluded', 'turboget_min_size_kb'], (res) => {
      if (res.turboget_enabled !== undefined) this.isEnabled = res.turboget_enabled;
      if (res.turboget_extensions) this.interceptedExtensions = res.turboget_extensions;
      if (res.turboget_excluded) this.excludedDomains = res.turboget_excluded;
      this.minSizeKb = Math.max(0, Number(res.turboget_min_size_kb) || 0);
    });
  }

  /** Called when the page saw an Alt+click on a link. */
  public skipNextCapture(): void {
    this.skipUntil = Date.now() + 8000;
  }

  private shouldIntercept(item: chrome.downloads.DownloadItem): { take: boolean; filename: string } {
    const url = item.finalUrl || item.url;
    if (!url || !/^(https?|ftp):/i.test(url)) return { take: false, filename: '' };

    try {
      const hostname = new URL(url).hostname;
      if (this.excludedDomains.some((d) => d && hostname.includes(d))) return { take: false, filename: '' };
    } catch {
      return { take: false, filename: '' };
    }

    // item.filename here is the browser's suggestion, already based on Content-Disposition
    let filename = baseName(item.filename || '');
    if (!filename) {
      try {
        filename = decodeURIComponent(baseName(new URL(url).pathname));
      } catch {
        filename = '';
      }
    }

    const dot = filename.lastIndexOf('.');
    const ext = dot > 0 ? filename.slice(dot + 1).toLowerCase() : '';
    if (ext && this.interceptedExtensions.includes(ext)) return { take: true, filename };

    // No known extension: decide by content type (e.g. "download.php?id=12" serving an .exe)
    const mime = (item.mime || '').toLowerCase();
    if (!ext && DOWNLOADABLE_MIME.some((m) => mime.startsWith(m))) return { take: true, filename };

    return { take: false, filename };
  }

  private async capture(item: chrome.downloads.DownloadItem): Promise<boolean> {
    const url = item.finalUrl || item.url;
    if (!this.isEnabled) {
      tgLog(`Captura desactivada: ${baseName(item.filename || '') || url}`);
      return false;
    }
    if (Date.now() < this.skipUntil) {
      this.skipUntil = 0; // only that one download
      tgLog(`No capturada (Alt+clic): ${baseName(item.filename || '') || url}`);
      return false;
    }
    const { take, filename } = this.shouldIntercept(item);
    if (!take) {
      tgLog(`No capturada (tipo no incluido): ${filename || url} [${item.mime || 'sin tipo'}]`);
      return false;
    }
    const size = item.fileSize > 0 ? item.fileSize : item.totalBytes > 0 ? item.totalBytes : 0;
    if (this.minSizeKb > 0 && size > 0 && size < this.minSizeKb * 1024) {
      tgLog(`No capturada (menor de ${this.minSizeKb} KB): ${filename || url}`);
      return false;
    }
    tgLog(`Capturando ${filename || url}`);

    let cookieString = '';
    try {
      const cookies = await chrome.cookies.getAll({ url });
      cookieString = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    } catch {
      // cookies are optional
    }

    // Hand it to TurboGet FIRST; only cancel the browser download once TurboGet accepted it.
    const res = await this.nativeClient.sendDownload({
      url,
      filename: filename || undefined,
      referer: item.referrer || undefined,
      cookies: cookieString || undefined,
      userAgent: navigator.userAgent,
      fileSize: item.fileSize > 0 ? item.fileSize : undefined,
    });
    if (!res.success) {
      tgLog(`TurboGet no aceptó ${filename || url}: ${res.error ?? 'sin detalle'} → la descarga sigue en el navegador`);
      return false;
    }
    tgLog(`Enviada a TurboGet${res.queued ? ' (en cola)' : ''}: ${filename || url}`);

    try {
      await chrome.downloads.cancel(item.id);
      await chrome.downloads.erase({ id: item.id });
    } catch (e) {
      tgLog(`No se pudo cancelar la descarga del navegador: ${(e as Error)?.message ?? e}`);
    }

    chrome.action.setBadgeText({ text: 'OK' });
    chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 3000);
    return true;
  }

  private registerDownloadListener(): void {
    // Fires once the server answered, so the real file name and content type are known.
    chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
      this.capture(item)
        .catch((e) => {
          tgLog(`Error al capturar: ${(e as Error)?.message ?? e}`);
          return false;
        })
        .then((taken) => {
          if (!taken) suggest();
        });
      return true; // we call suggest() asynchronously
    });
  }
}
