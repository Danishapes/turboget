import { NativeMessagingClient } from './native-client.ts';
import { DownloadInterceptor } from './interceptor.ts';
import { setupContextMenus } from './context-menus.ts';
import { MediaSniffer } from './media-sniffer.ts';
import { grabInTab, isPageOnlyMediaUrl, setupPageUploads } from './page-upload.ts';
import { setupSelfUpdate } from './self-update.ts';

const nativeClient = new NativeMessagingClient();
const interceptor = new DownloadInterceptor(nativeClient);
const mediaSniffer = new MediaSniffer();
setupContextMenus(nativeClient);
setupPageUploads(nativeClient);
setupSelfUpdate();

// Forward status and media events
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'get_status') {
    if (!nativeClient.isConnected) {
      nativeClient.tryFallback().finally(() => {
        sendResponse({
          isConnected: nativeClient.isConnected,
          channel: nativeClient.activeChannel,
          isEnabled: interceptor.isEnabled,
        });
      });
      return true;
    }

    sendResponse({
      isConnected: nativeClient.isConnected,
      channel: nativeClient.activeChannel,
      isEnabled: interceptor.isEnabled,
    });
    return true;
  }

  if (msg.type === 'skip_next_capture') {
    interceptor.skipNextCapture();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'toggle_interception') {
    interceptor.isEnabled = msg.enabled;
    chrome.storage.sync.set({ turboget_enabled: msg.enabled });
    sendResponse({ isEnabled: interceptor.isEnabled });
    return true;
  }

  if (msg.type === 'get_sniffed_media') {
    const tabId = msg.tabId || sender.tab?.id;
    const media = tabId ? mediaSniffer.getMediaForTab(tabId) : [];
    sendResponse({ media });
    return true;
  }

  if (msg.type === 'report_iframe_media') {
    const tabId = sender.tab?.id;
    if (tabId && msg.payload) {
      mediaSniffer.addDirectMedia(tabId, {
        url: msg.payload.url,
        filename: msg.payload.filename || 'video.mp4',
        mimeType: msg.payload.mimeType || 'video/mp4',
        sizeFormatted: msg.payload.sizeFormatted || 'Video Stream',
        tabId,
        pageTitle: sender.tab?.title,
        pageUrl: sender.tab?.url,
        isStream: Boolean(msg.payload.isStream),
      });
    }
    sendResponse({ success: true });
    return true;
  }

  if (msg.type === 'get_tab_title') {
    sendResponse({
      title: sender.tab?.title || 'Video',
      url: sender.tab?.url || '',
    });
    return true;
  }

  if (msg.type === 'add_download_from_content') {
    const payload = msg.payload || {};
    const url = payload.url;
    const referrer = payload.referrer || sender.tab?.url;

    // WhatsApp Web & co.: only the tab can read the file (from the popup or the sniffed list).
    if (isPageOnlyMediaUrl(url) || isPageOnlyMediaUrl(referrer)) {
      grabInTab(sender.tab?.id).then(sendResponse);
      return true;
    }

    (async () => {
      let cookieString = '';
      try {
        if (url) {
          const cookies = await chrome.cookies.getAll({ url });
          cookieString = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
        }
      } catch {}

      const effectivePayload = {
        ...payload,
        referrer,
        referer: referrer,
        cookies: cookieString || undefined,
        userAgent: navigator.userAgent,
      };

      const res = await nativeClient.sendAddDownload(effectivePayload);
      sendResponse(res);
    })();

    return true;
  }
});
