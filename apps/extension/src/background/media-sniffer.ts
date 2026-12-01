// TurboGet Background: webRequest media sniffer & stream detector

export interface SniffedMedia {
  id: string;
  url: string;
  filename: string;
  mimeType: string;
  size?: number;
  sizeFormatted?: string;
  tabId: number;
  pageTitle?: string;
  pageUrl?: string;
  timestamp: number;
  isStream: boolean;
}

export class MediaSniffer {
  private mediaByTab = new Map<number, Map<string, SniffedMedia>>();

  constructor() {
    this.initSniffer();
    this.initTabCleaners();
  }

  private initSniffer(): void {
    if (!chrome.webRequest || !chrome.webRequest.onHeadersReceived) {
      return;
    }

    chrome.webRequest.onHeadersReceived.addListener(
      (details) => this.handleHeaders(details),
      { urls: ['<all_urls>'] },
      ['responseHeaders']
    );
  }

  private initTabCleaners(): void {
    chrome.tabs.onRemoved.addListener((tabId) => {
      this.mediaByTab.delete(tabId);
    });

    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (changeInfo.status === 'loading' && changeInfo.url) {
        // If the main frame navigates to a new URL, clear old sniffed media
        this.mediaByTab.delete(tabId);
        chrome.action.setBadgeText({ tabId, text: '' });
      }
    });
  }

  private handleHeaders(details: chrome.webRequest.WebResponseHeadersDetails): void {
    if (details.tabId < 0) return;

    const url = details.url;
    if (!url || url.startsWith('chrome-extension://') || url.startsWith('chrome://')) {
      return;
    }

    const headers = details.responseHeaders || [];
    let contentType = '';
    let contentLength = 0;

    for (const h of headers) {
      const name = h.name.toLowerCase();
      if (name === 'content-type') {
        contentType = (h.value || '').toLowerCase();
      } else if (name === 'content-length') {
        contentLength = parseInt(h.value || '0', 10);
      }
    }

    const isVideoMime = contentType.startsWith('video/')
      || contentType.includes('application/x-mpegurl')
      || contentType.includes('application/vnd.apple.mpegurl')
      || contentType.includes('application/dash+xml')
      || contentType.includes('video/mp2t');

    const isAudioMime = contentType.startsWith('audio/');

    const cleanUrl = url.split('?')[0].toLowerCase();
    const isVideoExt = cleanUrl.endsWith('.mp4')
      || cleanUrl.endsWith('.m3u8')
      || cleanUrl.includes('/m3u8')
      || cleanUrl.endsWith('.webm')
      || cleanUrl.endsWith('.mkv')
      || cleanUrl.endsWith('.flv')
      || cleanUrl.endsWith('.mpd')
      || cleanUrl.includes('/mpd')
      || cleanUrl.endsWith('.ts');

    const isAudioExt = cleanUrl.endsWith('.mp3')
      || cleanUrl.endsWith('.m4a')
      || cleanUrl.endsWith('.aac')
      || cleanUrl.endsWith('.wav')
      || cleanUrl.endsWith('.ogg');

    if (!isVideoMime && !isAudioMime && !isVideoExt && !isAudioExt) {
      return;
    }

    // Filter out tiny segments/ads/tracking (except m3u8 master playlists)
    const isM3u8 = contentType.includes('mpegurl') || cleanUrl.endsWith('.m3u8') || cleanUrl.includes('/m3u8');
    if (!isM3u8 && contentLength > 0 && contentLength < 100 * 1024) {
      return;
    }

    // Filter out individual TS fragments if we already have an m3u8 for this tab
    const tabMedia = this.getOrCreateTabMedia(details.tabId);
    if (cleanUrl.endsWith('.ts') && Array.from(tabMedia.values()).some((m) => m.url.includes('m3u8'))) {
      return;
    }

    // Derive readable filename
    let filename = url.split('/').pop()?.split('?')[0] || 'video';
    if (!filename.includes('.')) {
      filename += '.mp4';
    }

    const isStream = isM3u8 || cleanUrl.endsWith('.mpd') || cleanUrl.includes('/mpd') || contentType.includes('dash');
    const sizeFormatted = contentLength > 0
      ? this.formatBytes(contentLength)
      : (isStream ? 'Flujo HLS / Stream' : 'Video Web');

    const item: SniffedMedia = {
      id: `media-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      url,
      filename,
      mimeType: contentType || 'video/mp4',
      size: contentLength > 0 ? contentLength : undefined,
      sizeFormatted,
      tabId: details.tabId,
      timestamp: Date.now(),
      isStream,
    };

    tabMedia.set(url, item);

    // Update tab badge with count
    const count = tabMedia.size;
    if (count > 0) {
      chrome.action.setBadgeText({ tabId: details.tabId, text: `${count}` });
      chrome.action.setBadgeBackgroundColor({ tabId: details.tabId, color: '#0284c7' });
    }

    // Notify tab frames
    chrome.tabs.sendMessage(details.tabId, {
      type: 'media_sniffed_for_page',
      media: item,
    }).catch(() => {});
  }

  public getOrCreateTabMedia(tabId: number): Map<string, SniffedMedia> {
    let map = this.mediaByTab.get(tabId);
    if (!map) {
      map = new Map();
      this.mediaByTab.set(tabId, map);
    }
    return map;
  }

  public getMediaForTab(tabId: number): SniffedMedia[] {
    const map = this.mediaByTab.get(tabId);
    return map ? Array.from(map.values()) : [];
  }

  public addDirectMedia(tabId: number, item: Omit<SniffedMedia, 'id' | 'timestamp'>): void {
    const tabMedia = this.getOrCreateTabMedia(tabId);
    if (!tabMedia.has(item.url)) {
      const fullItem: SniffedMedia = {
        ...item,
        id: `media-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: Date.now(),
      };
      tabMedia.set(item.url, fullItem);
      chrome.action.setBadgeText({ tabId, text: `${tabMedia.size}` });
      chrome.action.setBadgeBackgroundColor({ tabId, color: '#0284c7' });
    }
  }

  private formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
}
