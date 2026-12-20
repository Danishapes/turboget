// TurboGet Content Script: floating video download panel & quality selector
// Supports top windows, nested iframes (embedded players) and media sniffing

import { grabPageVideo, isPageOnlySite } from './page-grab.ts';
import { extensionAlive, sendToExtension } from './messaging.ts';
import { initAltBypass } from './alt-bypass.ts';

const PANEL_ID = 'turboget-overlay-panel';
const EXT_VERSION = chrome.runtime.getManifest().version;
/** Marks the panels this copy of the script made (an older copy may still be running, see retireIfOrphaned). */
const INSTANCE_ID = Math.random().toString(36).slice(2);
let cachedTopTitle = '';

// Query top-level tab title if inside an iframe
if (window.self !== window.top) {
  sendToExtension({ type: 'get_tab_title' }, (res) => {
    if (res && res.title) {
      cachedTopTitle = res.title;
    }
  });
}

/** Tab titles carry an unread counter like "(66) Title - YouTube"; drop it and the site suffix. */
function cleanTabTitle(title: string): string {
  return title.replace(/^\(\d+\+?\)\s*/, '').replace(/\s*-\s*YouTube\s*$/i, '').trim();
}

/** Only drop characters Windows forbids in file names; keep accents, ñ, emoji... */
function safeFileTitle(title: string): string {
  return title.replace(/[<>:"/\\|?*\x00-\x1F]/g, '').replace(/\s+/g, ' ').trim() || 'video';
}

/**
 * Social / streaming sites that play video in pieces (MSE): the sniffed URLs are useless fragments,
 * yt-dlp needs the post's own link. Feeds and reel viewers also keep several <video> loaded at once.
 */
const PLATFORM_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|threads\.net|threads\.com|reddit\.com|bsky\.app|pinterest\.[a-z.]+|linkedin\.com|vimeo\.com|dailymotion\.com|twitch\.tv|kick\.com|rumble\.com|bilibili\.com|vk\.com|9gag\.com|streamable\.com)$/i;

/** Feeds where the page URL is the timeline, never a video: without a post link there's nothing to send. */
const FEED_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|facebook\.com|twitter\.com|x\.com|threads\.net|threads\.com|reddit\.com|bsky\.app|pinterest\.[a-z.]+|linkedin\.com)$/i;

/** Path of a single post / video on those sites; group 1 is its id. */
const POST_PATH = /\/(?:p|reels?|tv|videos?|status|posts?|pin|comments|shorts)\/([\w-]+)/;

/** Id of the post a path points to, or undefined. Ignores Reddit's "/r/<name>" so r/videos isn't a post. */
function postIdOf(pathname: string): string | undefined {
  if (/\/reels?\/audio\//.test(pathname)) return undefined; // Instagram's "original audio" page, not a post
  return pathname.replace(/^\/r\/[^/]+/, '').match(POST_PATH)?.[1];
}

function isPlatformSite(): boolean {
  return PLATFORM_HOSTS.test(window.location.hostname);
}

/**
 * Link of the post that holds this video in a feed. Climbs from the video until an ancestor contains
 * post links; if that ancestor already holds several posts, keeps the link closest to the video on screen.
 */
function findPostLink(videoEl: HTMLVideoElement): string | null {
  const v = videoEl.getBoundingClientRect();
  const videoMid = (v.top + v.bottom) / 2;
  let node: HTMLElement | null = videoEl.parentElement;
  for (let depth = 0; node && node !== document.body && depth < 60; depth++, node = node.parentElement) {
    const byPost = new Map<string, HTMLAnchorElement>();
    node.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
      let id: string | undefined;
      try {
        const u = new URL(a.href);
        if (u.hostname !== window.location.hostname) return;
        id = postIdOf(u.pathname);
      } catch {
        return;
      }
      if (id && !byPost.has(id)) byPost.set(id, a);
    });
    if (byPost.size === 0) continue;
    if (byPost.size === 1) return byPost.values().next().value!.href;

    let best: HTMLAnchorElement | null = null;
    let bestDist = Infinity;
    byPost.forEach((a) => {
      const r = a.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const dist = Math.abs((r.top + r.bottom) / 2 - videoMid);
      if (dist < bestDist) {
        best = a;
        bestDist = dist;
      }
    });
    return best ? (best as HTMLAnchorElement).href : null;
  }
  return null;
}

/**
 * Link to the post that owns this video, for yt-dlp. Null when the site is not a known platform;
 * '' when it is a feed and the video's post could not be found (the feed URL would only fail).
 */
function platformPermalink(videoEl?: HTMLVideoElement | null): string | null {
  if (!isPlatformSite()) return null;
  if (postIdOf(window.location.pathname) || new URLSearchParams(window.location.search).has('v')) {
    return window.location.href;
  }
  const link = videoEl ? findPostLink(videoEl) : null;
  if (link) return link;
  return FEED_HOSTS.test(window.location.hostname) ? '' : window.location.href;
}

/**
 * The video the user is actually looking at: the one with the most area on screen (playing ones first).
 * Pages like Instagram keep the feed and the neighbouring reels loaded behind the current one.
 */
function pickMainVideo(): HTMLVideoElement | null {
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  let best: HTMLVideoElement | null = null;
  let bestScore = 0;
  const scores = new Map<HTMLVideoElement, number>();
  document.querySelectorAll('video').forEach((v) => {
    const r = v.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, viewW) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, viewH) - Math.max(r.top, 0));
    if (w < 120 || h < 80) return; // hidden, off screen or a tiny preview
    let score = w * h * (v.paused ? 1 : 2);
    // A video covered by something else (the feed behind an open post) barely counts.
    if (!isOnTop(v, Math.max(r.left, 0) + w / 2, Math.max(r.top, 0) + h / 2)) score *= 0.05;
    scores.set(v, score);
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  });
  // Keep the current video while it is still a good candidate: switching rebuilds the button,
  // and doing that while the user is clicking it swallows the click.
  const current = panelVideo ? scores.get(panelVideo) : undefined;
  if (current !== undefined && current >= bestScore * 0.6) return panelVideo;
  return best;
}

/** True when the video (or its own player overlay) is what the user sees at this point of the screen. */
function isOnTop(video: HTMLVideoElement, x: number, y: number): boolean {
  const hit = document.elementFromPoint(x, y);
  if (!hit || hit === video || hit.closest(`#${PANEL_ID}`)) return true;
  // Players lay transparent controls over the video: accept anything inside the video's nearby ancestors.
  let anc: Element | null = video.parentElement;
  for (let i = 0; anc && i < 6; i++, anc = anc.parentElement) {
    if (anc.contains(hit)) return true;
  }
  return false;
}

function getBestVideoTitle(videoEl?: HTMLVideoElement | null): string {
  if (cachedTopTitle) {
    return cleanTabTitle(cachedTopTitle);
  }

  // The tab only says "Instagram": name the file after the post's code instead.
  if (/(^|\.)instagram\.com$/i.test(window.location.hostname)) {
    const code = platformPermalink(videoEl ?? pickMainVideo())?.match(/\/(?:p|reels?|tv)\/([\w-]+)/)?.[1];
    return code ? `Instagram ${code}` : 'Instagram video';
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
  const permalink = platformPermalink(videoEl);
  if (permalink !== null) {
    return permalink || window.location.href;
  }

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

/** Sites whose video is copied from the page as is (WhatsApp Web): no qualities to choose from. */
const ORIGINAL_ONLY: QualityItem[] = [
  { id: 'original', label: 'MP4 • Calidad original', resBadge: 'MP4', badgeClass: 'tg-badge-fhd', ext: 'mp4', isAudio: false },
];

function qualityOptions(): QualityItem[] {
  return isPageOnlySite() ? ORIGINAL_ONLY : QUALITY_OPTIONS;
}

/** Copies the page's own video and sends it to TurboGet, showing the progress on the button. */
async function sendPageOnlyVideo(triggerBtn: HTMLButtonElement, videoEl: HTMLVideoElement | null): Promise<void> {
  const label = triggerBtn.querySelector('.tg-btn-label');
  const original = label?.textContent ?? '';
  const show = (text: string) => {
    if (label) label.textContent = text;
  };
  triggerBtn.disabled = true;
  const res = await grabPageVideo(videoEl ?? pickMainVideo(), show);
  triggerBtn.disabled = false;
  if (res.success) triggerBtn.classList.add('tg-success');
  show(res.success ? '¡Enviado a TurboGet!' : `No se pudo: ${res.error ?? 'error desconocido'}`);
  setTimeout(() => {
    triggerBtn.classList.remove('tg-success');
    show(original);
  }, res.success ? 3000 : 6000);
}

/** The user closed the floating button with its X: keep it hidden until the page is reloaded. */
let videoBarDismissed = false;

/** Video the floating panel follows on platform sites (see followVideo). */
let panelVideo: HTMLVideoElement | null = null;
let followFrame = 0;

/**
 * Keeps a floating panel pinned to the top-right corner of its video. Used on platform sites,
 * whose players clip or cover anything placed inside them. `bottom`: pinned to the bottom-right
 * corner instead (WhatsApp statuses put their progress bar and header over the top of the video).
 */
function followVideo(panel: HTMLElement, video: HTMLVideoElement, bottom = false): void {
  cancelAnimationFrame(followFrame);
  // Inside a modal, "position: fixed" may be relative to a transformed ancestor instead of the
  // screen: measure where the panel really lands and correct by the difference.
  let offsetX = 0;
  let offsetY = 0;
  const step = () => {
    if (!panel.isConnected) return;
    const r = video.getBoundingClientRect();
    const viewW = document.documentElement.clientWidth;
    const onScreen = video.isConnected && r.width > 0 && r.bottom > 40 && r.top < window.innerHeight - 40;
    panel.style.setProperty('display', onScreen ? 'flex' : 'none', 'important');
    if (onScreen) {
      const wantTop = bottom
        ? Math.max(Math.min(r.bottom, window.innerHeight) - panel.offsetHeight - 14, Math.max(r.top, 0) + 10)
        : Math.max(r.top, 0) + 10;
      const wantLeft = Math.max(Math.min(r.right, viewW) - panel.offsetWidth - 18, 4);
      panel.style.setProperty('position', 'fixed', 'important');
      panel.style.setProperty('right', 'auto', 'important');
      panel.style.setProperty('top', `${wantTop + offsetY}px`, 'important');
      panel.style.setProperty('left', `${wantLeft + offsetX}px`, 'important');
      const got = panel.getBoundingClientRect();
      offsetX += wantLeft - got.left;
      offsetY += wantTop - got.top;
    }
    followFrame = requestAnimationFrame(step);
  };
  step();
}

/**
 * Where the floating panel lives: inside the modal that holds the video (Instagram's open post,
 * a reel viewer...) or else <body>. Outside the modal, the site treats a click on the button as a
 * click outside the post: it closes it or the page is inert and the click never arrives.
 */
function floatingHost(video: HTMLVideoElement): HTMLElement {
  return (video.closest('dialog, [role="dialog"], [aria-modal="true"], [popover]') as HTMLElement | null) || document.body;
}

/** Keeps the site's own handlers (close-on-outside-click, pause-on-tap...) from seeing clicks on the panel. */
function isolatePanelEvents(panel: HTMLElement): void {
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend', 'contextmenu']) {
    panel.addEventListener(type, (e) => e.stopPropagation());
  }
}

/**
 * The button only shows while its video is paused or has ended: while it plays it would cover
 * the player's own controls (fullscreen, settings...). Without a known video it always shows.
 */
function syncPanelWithPlayback(): void {
  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;
  const playing = !!panelVideo && panelVideo.isConnected && !panelVideo.paused && !panelVideo.ended;
  panel.classList.toggle('tg-playing', playing);
  if (playing) panel.querySelector('.tg-dropdown.tg-open')?.classList.remove('tg-open');
}

function injectVideoBar(customMediaUrl?: string): void {
  if (retireIfOrphaned()) return;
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
  const isYouTube = window.location.hostname.includes('youtube.com') || window.location.hostname.includes('youtu.be');
  const isInIframe = window.self !== window.top;
  // WhatsApp too: inside its status viewer the progress bar and header sit on top of our button.
  const floating = (isPlatformSite() || isPageOnlySite()) && !isInIframe;
  const videoEl = isYouTube
    ? pickMainVideo() || (document.querySelector('video') as HTMLVideoElement | null)
    : pickMainVideo();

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
  } else if (videoEl && floating) {
    targetContainer = floatingHost(videoEl);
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

  // If already attached to this targetContainer (or already following this video), nothing to re-inject
  if (
    existingPanel &&
    (floating ? panelVideo === videoEl && existingPanel.parentElement === targetContainer : targetContainer.contains(existingPanel))
  ) {
    // The player may swap its <video> for a new one inside the same container (next episode, server change).
    if (videoEl) panelVideo = videoEl;
    syncPanelWithPlayback();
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
  // One style sheet per version: reusing the one an older copy left in the page would miss new rules.
  const stylesId = `turboget-overlay-styles-${EXT_VERSION}`;
  if (!document.getElementById(stylesId)) {
    const styleEl = document.createElement('style');
    styleEl.id = stylesId;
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
      #${PANEL_ID}.tg-playing {
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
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
      #${PANEL_ID}.tg-up .tg-dropdown {
        top: auto !important;
        bottom: calc(100% + 5px) !important;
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
  panel.dataset.tgInstance = INSTANCE_ID;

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

  qualityOptions().forEach((item) => {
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

      if (isPageOnlySite()) {
        await sendPageOnlyVideo(triggerBtn, videoEl);
        return;
      }

      const videoTitle = getBestVideoTitle(videoEl);
      const permalink = platformPermalink(videoEl);

      // In a feed whose post link we couldn't find, sending the feed URL would only end in an error.
      if (permalink === '') {
        const label = triggerBtn.querySelector('.tg-btn-label');
        const original = label?.textContent ?? '';
        if (label) label.textContent = 'Abre el post del vídeo y vuelve a intentarlo';
        setTimeout(() => {
          if (label) label.textContent = original;
        }, 4000);
        return;
      }

      let mediaUrl = permalink || latestSniffedMediaUrl || customMediaUrl || getMediaSource(videoEl);

      // If still missing direct stream, query the background sniffer for any video/stream captured on this tab
      if (!permalink && (!mediaUrl || mediaUrl.startsWith('blob:') || mediaUrl === window.location.href)) {
        try {
          const bgRes = await new Promise<any>((res) => {
            sendToExtension({ type: 'get_sniffed_media' }, res);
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

      sendToExtension({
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

  // Clicks inside the panel stop here, so any click that reaches the page is outside it
  // (closeDropdownOnOutsideClick closes the menu).
  isolatePanelEvents(panel);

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

  panelVideo = videoEl;
  syncPanelWithPlayback();
  if (floating && videoEl) {
    const bottom = isPageOnlySite();
    panel.classList.toggle('tg-up', bottom); // menu opens upwards from the bottom corner
    followVideo(panel, videoEl, bottom);
  }
}

/** Videos that already have our listeners (scans run often; listeners must be added only once). */
const watchedVideos = new WeakSet<HTMLVideoElement>();

// Report each video as soon as it appears or plays
function scanFrameVideos(): void {
  document.querySelectorAll('video').forEach((video) => {
    if (watchedVideos.has(video)) return;
    watchedVideos.add(video);

    const reportMedia = () => {
      const src = video.src || video.querySelector('source')?.src;
      if (src && !src.startsWith('data:')) {
        sendToExtension({
          type: 'report_iframe_media',
          payload: {
            url: platformPermalink(video) || (src.startsWith('blob:') ? window.location.href : src),
            filename: `${safeFileTitle(getBestVideoTitle(video))}.mp4`,
            mimeType: 'video/mp4',
            isStream: src.includes('.m3u8'),
            sizeFormatted: 'Video Stream',
          },
        });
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
  });
}

let scanQueued = false;

/** Runs a scan at most every 250 ms: busy pages (Instagram, X...) mutate the DOM constantly. */
function queueScan(): void {
  if (scanQueued || retireIfOrphaned()) return;
  scanQueued = true;
  setTimeout(() => {
    scanQueued = false;
    if (retireIfOrphaned()) return;
    scanFrameVideos();
    injectVideoBar();
  }, 250);
}

let scanObserver: MutationObserver | null = null;
let scanInterval = 0;
let retired = false;

/**
 * When the extension reloads (update), this copy keeps running in open tabs but is cut off from
 * it: chrome.runtime.id disappears. It then stops for good and leaves the page to the new copy,
 * instead of fighting it over the button (each one removing the other's panel).
 */
function retireIfOrphaned(): boolean {
  if (retired) return true;
  if (extensionAlive()) return false;

  retired = true;
  scanObserver?.disconnect();
  clearInterval(scanInterval);
  cancelAnimationFrame(followFrame);
  window.removeEventListener('scroll', queueScan, { capture: true });
  document.removeEventListener('click', closeDropdownOnOutsideClick);
  for (const type of PLAYBACK_EVENTS) document.removeEventListener(type, syncPanelWithPlayback, true);
  const panel = document.getElementById(PANEL_ID);
  if (panel?.dataset.tgInstance === INSTANCE_ID) panel.remove();
  return true;
}

/** One listener for the whole page (the panel is rebuilt often; a listener per panel would pile up). */
function closeDropdownOnOutsideClick(): void {
  document.getElementById(PANEL_ID)?.querySelector('.tg-dropdown.tg-open')?.classList.remove('tg-open');
}

/** Playback changes that show or hide the button (media events do not bubble: listened to on capture). */
const PLAYBACK_EVENTS = ['play', 'playing', 'pause', 'ended', 'emptied'];

// Periodic check and event listeners
function initScanner(): void {
  // A button left by the previous version (cut off when the extension reloaded) no longer works.
  document.getElementById(PANEL_ID)?.remove();
  document.addEventListener('click', closeDropdownOnOutsideClick);
  for (const type of PLAYBACK_EVENTS) document.addEventListener(type, syncPanelWithPlayback, true);
  scanFrameVideos();
  injectVideoBar();

  // Watch DOM mutations (e.g. dynamic iframe loading, tabs switching)
  scanObserver = new MutationObserver(queueScan);
  scanObserver.observe(document.body || document.documentElement, { childList: true, subtree: true });

  // Scrolling a feed / reel viewer changes which video is on screen
  window.addEventListener('scroll', queueScan, { capture: true, passive: true });

  // YouTube SPA navigation events
  window.addEventListener('yt-navigate-finish', () => {
    setTimeout(injectVideoBar, 300);
    setTimeout(injectVideoBar, 1200);
  });
  window.addEventListener('spfdone', () => {
    setTimeout(injectVideoBar, 300);
  });

  // Re-check periodically
  scanInterval = window.setInterval(() => {
    if (retireIfOrphaned()) return;
    scanFrameVideos();
    injectVideoBar();
  }, 1800);
}

/**
 * After an update the background also injects this script into open tabs, so a tab that loaded
 * meanwhile could get it twice: run once per version (two copies would grab and send twice).
 */
const INSTANCE_KEY = `__turbogetContent_${EXT_VERSION}`;
const alreadyRunning = Boolean((window as any)[INSTANCE_KEY]);
(window as any)[INSTANCE_KEY] = true;

if (!alreadyRunning) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initScanner);
  } else {
    initScanner();
  }
  chrome.runtime.onMessage.addListener(onExtensionMessage);
  initAltBypass();
}

// Listen for sniffed media broadcasts from background webRequest
function onExtensionMessage(msg: any, _sender: chrome.runtime.MessageSender, sendResponse: (r?: any) => void): boolean | undefined {
  if (msg.type === 'media_sniffed_for_page' && msg.media) {
    if (msg.media.url && !msg.media.url.endsWith('.ts')) {
      latestSniffedMediaUrl = msg.media.url;
    }
    injectVideoBar(msg.media.url);
    sendResponse({ received: true });
    return true;
  }

  // The popup chose a WhatsApp video: only this page can read it (top frame only, or every frame answers).
  if (msg.type === 'grab_page_video') {
    if (window.self !== window.top) return false;
    grabPageVideo(pickMainVideo() || document.querySelector('video')).then(sendResponse);
    return true;
  }

  if (msg.type === 'get_page_media') {
    const isYouTube = window.location.hostname.includes('youtube.com') || window.location.hostname.includes('youtu.be');
    const video = pickMainVideo() || document.querySelector('video');
    const title = getBestVideoTitle(video);
    const url = getMediaSource(video);

    sendResponse({
      title,
      url,
      isYouTube,
      qualities: qualityOptions().map((q) => ({
        id: q.id,
        label: q.label,
        resBadge: q.resBadge,
        ext: q.ext,
        isAudio: q.isAudio,
      })),
    });
    return true;
  }
  return undefined;
}
