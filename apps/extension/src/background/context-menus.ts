import { NativeMessagingClient } from './native-client.ts';

export function setupContextMenus(nativeClient: NativeMessagingClient): void {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({
      id: 'turboget_download_link',
      title: 'Descargar con TurboGet',
      contexts: ['link'],
    });

    chrome.contextMenus.create({
      id: 'turboget_download_media',
      title: 'Descargar este video/audio con TurboGet',
      contexts: ['video', 'audio'],
    });

    chrome.contextMenus.create({
      id: 'turboget_download_image',
      title: 'Descargar imagen con TurboGet',
      contexts: ['image'],
    });

    chrome.contextMenus.create({
      id: 'turboget_download_all',
      title: 'Descargar todos los enlaces de la página con TurboGet',
      contexts: ['page'],
    });
  });

  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    let targetUrl: string | undefined;

    if (info.menuItemId === 'turboget_download_link' && info.linkUrl) {
      targetUrl = info.linkUrl;
    } else if (info.menuItemId === 'turboget_download_media' && info.srcUrl) {
      targetUrl = info.srcUrl;
    } else if (info.menuItemId === 'turboget_download_image' && info.srcUrl) {
      targetUrl = info.srcUrl;
    }

    if (targetUrl) {
      let cookieString = '';
      try {
        const cookies = await chrome.cookies.getAll({ url: targetUrl });
        cookieString = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
      } catch {}

      await nativeClient.sendDownload({
        url: targetUrl,
        referer: tab?.url,
        cookies: cookieString || undefined,
      });

      chrome.action.setBadgeText({ text: '+1' });
      chrome.action.setBadgeBackgroundColor({ color: '#3b82f6' });
      setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2000);
    }
  });
}
