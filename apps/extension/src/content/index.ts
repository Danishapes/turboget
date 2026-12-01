// TurboGet Content Script: floating video download panel & quality selector
// Supports top windows, nested iframes (embedded players) and media sniffing

const PANEL_ID = 'turboget-overlay-panel';
let cachedTopTitle = '';

// Query top-level tab title if inside an iframe
if (window.self !== window.top) {
  try {
    chrome.runtime.sendMessage({ type: 'get_tab_title' }, (res) => {
      if (res && res.title) {
        cachedTopTitle = res.title;
      }
    });
  } catch {}
}

/** Tab titles carry an unread counter like "(66) Title - YouTube"; drop it and the site suffix. */
function cleanTabTitle(title: string): string {
  return title.replace(/^\(\d+\+?\)\s*/, '').replace(/\s*-\s*YouTube\s*$/i, '').trim();
}

/** Only drop characters Windows forbids in file names; keep accents, ñ, emoji... */
function safeFileTitle(title: string): string {
  return title.replace(/[<>:"/\\|?*\x00-\x1F]/g, '').replace(/\s+/g, ' ').trim() || 'video';
}

function getBestVideoTitle(): string {
  if (cachedTopTitle) {
    return cleanTabTitle(cachedTopTitle);
  }

  const isYouTube = window.location.hostname.includes('youtube.com') || window.location.hostname.includes('youtu.be');
  if (isYouTube) {
    const ytTitle = document.querySelector(
      'h1.ytd-watch-metadata yt-formatted-string, #title yt-formatted-string, ytd-video-primary-info-renderer #title, h1.title'
    )?.textContent?.trim();
    if (ytTitle) return ytTitle;

    const metaTitle = (document.querySelector('meta[name="title"]') as HTMLMetaElement)?.content;
    if (metaTitle) return metaTitle;

    return cleanTabTitle(document.title) || 'YouTube Video';
  }

  // Look for prominent headings on video pages
  const pageH1 = document.querySelector('h1, .entry-title, .title, .episode-title')?.textContent?.trim();
  if (pageH1 && pageH1.length > 3) {
    return pageH1;
  }

  return cleanTabTitle(document.title) || 'Video';
}

let latestSniffedMediaUrl = '';

function getMediaSource(videoEl?: HTMLVideoElement | null): string {
  if (latestSniffedMediaUrl) {
    return latestSniffedMediaUrl;
  }

  const isYouTube = window.location.hostname.includes('youtube.com') || window.location.hostname.includes('youtu.be');
  if (isYouTube) {
    return window.location.href;
  }

  if (videoEl?.src && !videoEl.src.startsWith('blob:') && !videoEl.src.startsWith('data:')) {
    return videoEl.src;
  }

  const source = videoEl?.querySelector('source');
  if (source?.src && !source.src.startsWith('blob:') && !source.src.startsWith('data:')) {
    return source.src;
  }

  return window.location.href;
}

interface QualityItem {
  id: string;
  label: string;
  resBadge: string;
  badgeClass: string;
  ext: string;
  isAudio: boolean;
}

const QUALITY_OPTIONS: QualityItem[] = [
  { id: '1080p', label: 'MP4 • Full HD (1080p)', resBadge: '1080p', badgeClass: 'tg-badge-fhd', ext: 'mp4', isAudio: false },
  { id: '720p', label: 'MP4 • HD (720p)', resBadge: '720p', badgeClass: 'tg-badge-hd', ext: 'mp4', isAudio: false },
  { id: '480p', label: 'MP4 • Estándar (480p)', resBadge: '480p', badgeClass: 'tg-badge-sd', ext: 'mp4', isAudio: false },
  { id: '360p', label: 'MP4 • Básico (360p)', resBadge: '360p', badgeClass: 'tg-badge-sd', ext: 'mp4', isAudio: false },
  { id: 'audio', label: 'Solo Audio • MP3 (320kbps)', resBadge: 'MP3', badgeClass: 'tg-badge-audio', ext: 'mp3', isAudio: true },
];

/** The user closed the floating button with its X: keep it hidden until the page is reloaded. */
let videoBarDismissed = false;

function injectVideoBar(customMediaUrl?: string): void {
  if (customMediaUrl && !customMediaUrl.endsWith('.ts')) {
    latestSniffedMediaUrl = customMediaUrl;
  }

  // Check if panel already exists in document
  let existingPanel = document.getElementById(PANEL_ID);

  if (videoBarDismissed) {
    existingPanel?.remove();
    return;
  }

  // Find the video element on page or frame
  const videoEl = document.querySelector('video') as HTMLVideoElement | null;
  const isYouTube = window.location.hostname.includes('youtube.com') || window.location.hostname.includes('youtu.be');
  const isInIframe = window.self !== window.top;

  // On YouTube, only show on video watch/shorts pages
  if (isYouTube && !window.location.href.includes('/watch') && !window.location.href.includes('/shorts/')) {
    if (existingPanel) existingPanel.remove();
    return;
  }

  // Find suitable container:
  let targetContainer: HTMLElement | null = null;
  if (isYouTube) {
    targetContainer = document.querySelector('#movie_player')
      || document.querySelector('.html5-video-player')
      || document.querySelector('#player-container')
      || document.querySelector('#ytd-player')
      || videoEl?.parentElement
      || document.body;
  } else if (videoEl) {
    targetContainer = (videoEl.closest('.video-js, .player-container, .html5-video-player, .jwplayer, .plyr, #player') as HTMLElement)
      || videoEl.parentElement
      || document.body;
  } else if (isInIframe) {
    // If inside an iframe and there's a player div or body
    targetContainer = document.querySelector('#player, .player, .video-player, body') as HTMLElement;
  } else {
    // Check if there is an embedded iframe player on the main page
    const playerIframe = document.querySelector('iframe[src*="embed"], iframe[src*="stream"], iframe[src*="player"], .video-container iframe, #video_player iframe') as HTMLIFrameElement | null;
    if (playerIframe && customMediaUrl) {
      targetContainer = (playerIframe.closest('.video-container, .player-container, .tab-content') as HTMLElement)
        || playerIframe.parentElement
        || document.body;
    }
  }

  if (!targetContainer) return;

  // If already attached to this targetContainer, nothing to re-inject
  if (existingPanel && targetContainer.contains(existingPanel)) {
    return;
  }

  if (existingPanel) {
    existingPanel.remove();
  }

  // Ensure target container has relative positioning
  const comp = window.getComputedStyle(targetContainer);
  if (comp.position === 'static' && targetContainer !== document.body) {
    targetContainer.style.position = 'relative';
  }

  // Inject the panel CSS if not yet present
  if (!document.getElementById('turboget-overlay-styles')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'turboget-overlay-styles';
    styleEl.textContent = `
      #${PANEL_ID} {
        position: absolute !important;
        top: ${isYouTube ? '14px' : '10px'} !important;
        right: ${isYouTube ? '70px' : '18px'} !important;
        z-index: 2147483647 !important;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        user-select: none !important;
        pointer-events: auto !important;
        direction: ltr !important;
        box-sizing: border-box !important;
        display: flex !important;
        align-items: center !important;
        gap: 4px !important;
      }
      #${PANEL_ID} * {
        box-sizing: border-box !important;
      }
      .tg-close-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 22px !important;
        height: 22px !important;
        padding: 0 !important;
        margin: 0 !important;
        background: rgba(15, 23, 42, 0.9) !important;
        color: #94a3b8 !important;
        border: 1px solid rgba(148, 163, 184, 0.45) !important;
        border-radius: 50% !important;
        cursor: pointer !important;
        opacity: 0.75 !important;
        transition: all 0.15s ease !important;
      }
      .tg-close-btn:hover {
        opacity: 1 !important;
        color: #f87171 !important;
        border-color: #f87171 !important;
      }
      .tg-btn {
        display: inline-flex !important;
        align-items: center !important;
        gap: 7px !important;
        padding: 6px 12px !important;
        background: linear-gradient(135deg, rgba(15, 23, 42, 0.96) 0%, rgba(30, 41, 59, 0.98) 100%) !important;
        color: #38bdf8 !important;
        border: 1px solid rgba(56, 189, 248, 0.65) !important;
        border-radius: 6px !important;
        font-size: 11.5px !important;
        font-weight: 700 !important;
        cursor: pointer !important;
        box-shadow: 0 4px 18px rgba(0, 0, 0, 0.7), 0 0 10px rgba(56, 189, 248, 0.25) !important;
        backdrop-filter: blur(8px) !important;
        -webkit-backdrop-filter: blur(8px) !important;
        transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
      }
      .tg-btn:hover {
        background: linear-gradient(135deg, rgba(30, 41, 59, 0.98) 0%, rgba(15, 23, 42, 1) 100%) !important;
        border-color: #38bdf8 !important;
        transform: translateY(-1px) scale(1.02) !important;
        box-shadow: 0 6px 22px rgba(0, 0, 0, 0.8), 0 0 16px rgba(56, 189, 248, 0.45) !important;
      }
      .tg-btn.tg-success {
        border-color: #10b981 !important;
        color: #10b981 !important;
        background: linear-gradient(135deg, rgba(6, 78, 59, 0.95) 0%, rgba(15, 23, 42, 0.98) 100%) !important;
        box-shadow: 0 4px 18px rgba(0, 0, 0, 0.7), 0 0 12px rgba(16, 185, 129, 0.4) !important;
      }
      .tg-dropdown {
        position: absolute !important;
        top: calc(100% + 5px) !important;
        right: 0 !important;
        min-width: 250px !important;
        background: rgba(15, 23, 42, 0.98) !important;
        border: 1px solid rgba(56, 189, 248, 0.45) !important;
        border-radius: 8px !important;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.9), 0 0 20px rgba(56, 189, 248, 0.2) !important;
        backdrop-filter: blur(12px) !important;
        -webkit-backdrop-filter: blur(12px) !important;
        padding: 5px !important;
        display: none;
        flex-direction: column !important;
        gap: 2px !important;
        z-index: 2147483647 !important;
        animation: tgFadeIn 0.15s ease-out !important;
      }
      .tg-dropdown.tg-open {
        display: flex !important;
      }
      @keyframes tgFadeIn {
        from { opacity: 0; transform: translateY(-4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .tg-dropdown-header {
        padding: 5px 8px !important;
        font-size: 10px !important;
        font-weight: 700 !important;
        text-transform: uppercase !important;
        letter-spacing: 0.6px !important;
        color: #94a3b8 !important;
        border-bottom: 1px solid rgba(56, 189, 248, 0.15) !important;
        margin-bottom: 3px !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
      }
      .tg-menu-item {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        padding: 6px 8px !important;
        border-radius: 5px !important;
        cursor: pointer !important;
        transition: all 0.15s ease !important;
        color: #f1f5f9 !important;
        font-size: 11.5px !important;
        font-weight: 600 !important;
      }
      .tg-menu-item:hover {
        background: rgba(56, 189, 248, 0.18) !important;
        color: #38bdf8 !important;
        transform: translateX(2px) !important;
      }
      .tg-badge {
        font-size: 9.5px !important;
        font-weight: 800 !important;
        padding: 2px 5px !important;
        border-radius: 4px !important;
        letter-spacing: 0.3px !important;
      }
      .tg-badge-fhd { background: rgba(59, 130, 246, 0.3) !important; color: #60a5fa !important; border: 1px solid rgba(96, 165, 250, 0.4) !important; }
      .tg-badge-hd { background: rgba(14, 165, 233, 0.25) !important; color: #38bdf8 !important; border: 1px solid rgba(56, 189, 248, 0.4) !important; }
      .tg-badge-sd { background: rgba(148, 163, 184, 0.2) !important; color: #cbd5e1 !important; border: 1px solid rgba(148, 163, 184, 0.3) !important; }
      .tg-badge-audio { background: rgba(168, 85, 247, 0.25) !important; color: #c084fc !important; border: 1px solid rgba(192, 132, 252, 0.4) !important; }
    `;
    document.head.appendChild(styleEl);
  }

  // Create Panel container
  const panel = document.createElement('div');
  panel.id = PANEL_ID;

  // Build trigger button
  const triggerBtn = document.createElement('button');
  triggerBtn.className = 'tg-btn';
  triggerBtn.type = 'button';
  triggerBtn.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
      <polyline points="7 10 12 15 17 10"></polyline>
      <line x1="12" y1="15" x2="12" y2="3"></line>
    </svg>
    <span class="tg-btn-label">Descargar este video</span>
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="6 9 12 15 18 9"></polyline>
    </svg>
  `;

  // Build dropdown menu
  const dropdown = document.createElement('div');
  dropdown.className = 'tg-dropdown';

  const headerDiv = document.createElement('div');
  headerDiv.className = 'tg-dropdown-header';
  headerDiv.innerHTML = `
    <span>Resolución / Formato</span>
    <span style="color: #38bdf8; font-size: 9px;">⚡ TurboGet</span>
  `;
  dropdown.appendChild(headerDiv);

  QUALITY_OPTIONS.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'tg-menu-item';
    row.dataset.quality = item.id;
    row.innerHTML = `
      <span>${item.label}</span>
      <span class="tg-badge ${item.badgeClass}">${item.resBadge}</span>
    `;

    row.addEventListener('click', async (e) => {
      e.stopPropagation();
      dropdown.classList.remove('tg-open');

      const videoTitle = getBestVideoTitle();
      let mediaUrl = latestSniffedMediaUrl || customMediaUrl || getMediaSource(videoEl);

      // If still missing direct stream, query the background sniffer for any video/stream captured on this tab
      if (!mediaUrl || mediaUrl.startsWith('blob:') || mediaUrl === window.location.href) {
        try {
          const bgRes = await new Promise<any>((res) => {
            chrome.runtime.sendMessage({ type: 'get_sniffed_media' }, res);
          });
          const streamItem = bgRes?.media?.find((m: any) => m.url?.includes('.m3u8') || m.url?.includes('.mpd') || m.isStream || m.url?.includes('.mp4'));
          if (streamItem?.url) {
            mediaUrl = streamItem.url;
            latestSniffedMediaUrl = streamItem.url;
          }
        } catch {}
      }

      if (!mediaUrl || mediaUrl.startsWith('blob:')) {
        mediaUrl = window.location.href;
      }

      const safeTitle = safeFileTitle(videoTitle);
      const cleanFilename = `${safeTitle} [${item.resBadge}].${item.ext}`;

      // Update button visual feedback
      triggerBtn.classList.add('tg-success');
      triggerBtn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        <span>¡${item.resBadge} enviado a TurboGet!</span>
      `;

      chrome.runtime.sendMessage({
        type: 'add_download_from_content',
        payload: {
          url: mediaUrl,
          filename: cleanFilename,
          referrer: window.location.href,
          format: item.id,
          category: item.isAudio ? 'music' : 'video',
        },
      }, () => {
        setTimeout(() => {
          triggerBtn.classList.remove('tg-success');
          triggerBtn.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            <span class="tg-btn-label">Descargar este video</span>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          `;
        }, 3000);
      });
    });

    dropdown.appendChild(row);
  });

  // Toggle dropdown on button click
  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    dropdown.classList.toggle('tg-open');
  });

  // Close dropdown on outside click
  document.addEventListener('click', (e) => {
    if (!panel.contains(e.target as Node)) {
      dropdown.classList.remove('tg-open');
    }
  });

  // X: hide the button on this page (it comes back after reloading the page)
  const closeBtn = document.createElement('button');
  closeBtn.className = 'tg-close-btn';
  closeBtn.type = 'button';
  closeBtn.title = 'Ocultar (vuelve a aparecer al recargar la página)';
  closeBtn.setAttribute('aria-label', 'Ocultar el botón de descarga');
  closeBtn.innerHTML = `
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
      <line x1="18" y1="6" x2="6" y2="18"></line>
      <line x1="6" y1="6" x2="18" y2="18"></line>
    </svg>
  `;
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    videoBarDismissed = true;
    panel.remove();
  });

  // Wrapper keeps the dropdown anchored under the main button, not under the X
  const btnWrap = document.createElement('div');
  btnWrap.style.cssText = 'position: relative !important;';
  btnWrap.appendChild(triggerBtn);
  btnWrap.appendChild(dropdown);

  panel.appendChild(btnWrap);
  panel.appendChild(closeBtn);
  targetContainer.appendChild(panel);
}

// If in an iframe, report video as soon as it appears or plays
function scanFrameVideos(): void {
  const video = document.querySelector('video');
  if (video) {
    injectVideoBar();

    const reportMedia = () => {
      const src = video.src || video.querySelector('source')?.src;
      if (src && !src.startsWith('data:')) {
        chrome.runtime.sendMessage({
          type: 'report_iframe_media',
          payload: {
            url: src.startsWith('blob:') ? window.location.href : src,
            filename: `${safeFileTitle(getBestVideoTitle())}.mp4`,
            mimeType: 'video/mp4',
            isStream: src.includes('.m3u8'),
            sizeFormatted: 'Video Stream',
          },
        }).catch(() => {});
      }
    };

    reportMedia();
    video.addEventListener('play', () => {
      injectVideoBar();
      reportMedia();
    });
    video.addEventListener('loadedmetadata', () => {
      injectVideoBar();
      reportMedia();
    });
  }
}

// Periodic check and event listeners
function initScanner(): void {
  scanFrameVideos();
  injectVideoBar();

  // Watch DOM mutations (e.g. dynamic iframe loading, tabs switching)
  const observer = new MutationObserver(() => {
    scanFrameVideos();
    injectVideoBar();
  });
  observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

  // YouTube SPA navigation events
  window.addEventListener('yt-navigate-finish', () => {
    setTimeout(injectVideoBar, 300);
    setTimeout(injectVideoBar, 1200);
  });
  window.addEventListener('spfdone', () => {
    setTimeout(injectVideoBar, 300);
  });

  // Re-check periodically
  setInterval(() => {
    scanFrameVideos();
    injectVideoBar();
  }, 1800);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initScanner);
} else {
  initScanner();
}

// Listen for sniffed media broadcasts from background webRequest
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'media_sniffed_for_page' && msg.media) {
    if (msg.media.url && !msg.media.url.endsWith('.ts')) {
      latestSniffedMediaUrl = msg.media.url;
    }
    injectVideoBar(msg.media.url);
    sendResponse({ received: true });
    return true;
  }

  if (msg.type === 'get_page_media') {
    const isYouTube = window.location.hostname.includes('youtube.com') || window.location.hostname.includes('youtu.be');
    const title = getBestVideoTitle();
    const url = getMediaSource(document.querySelector('video'));

    sendResponse({
      title,
      url,
      isYouTube,
      qualities: QUALITY_OPTIONS.map((q) => ({
        id: q.id,
        label: q.label,
        resBadge: q.resBadge,
        ext: q.ext,
        isAudio: q.isAudio,
      })),
    });
    return true;
  }
});
