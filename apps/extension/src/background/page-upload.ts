import { NativeMessagingClient } from './native-client.ts';
import { tgLog } from './log.ts';
import { mainWorldGrab } from './main-world-grab.ts';

/** Port name the content script opens to hand over media it read inside the page. */
export const PAGE_UPLOAD_PORT = 'turboget-page-upload';

/**
 * Media that only exists inside its tab: WhatsApp Web decrypts it in the page and serves it from
 * its own service worker, so neither yt-dlp nor TurboGet can fetch the URL from outside.
 */
export function isPageOnlyMediaUrl(url: string | undefined): boolean {
  try {
    return Boolean(url) && new URL(url!).hostname === 'web.whatsapp.com';
  } catch {
    return false;
  }
}

function base64ToBytes(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new ArrayBuffer(bin.length);
  const view = new Uint8Array(out);
  for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Receives a file from the content script in base64 chunks (runtime messages are JSON only),
 * uploads it to the app and queues it as a normal download.
 * Messages: {type:'start', filename, mimeType} → {type:'chunk', data}* → {type:'end'}.
 * Answer: {type:'done', success, error?}.
 */
export function setupPageUploads(nativeClient: NativeMessagingClient): void {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // The content script could not read the media itself: read it as the page does.
    if (msg?.type === 'grab_in_main_world' && sender.tab?.id !== undefined) {
      chrome.scripting
        .executeScript({
          target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] },
          world: 'MAIN',
          func: mainWorldGrab,
          args: [String(msg.src), String(msg.nonce)],
        })
        .then(() => sendResponse({ ok: true }))
        .catch((e) => sendResponse({ ok: false, error: (e as Error)?.message ?? String(e) }));
      return true;
    }
    // Failures inside the page, so they show up in the extension's log.
    if (msg?.type === 'tg_log' && typeof msg.text === 'string') {
      tgLog(msg.text);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== PAGE_UPLOAD_PORT) return;

    let filename = 'video.mp4';
    let mimeType = 'video/mp4';
    let parts: BlobPart[] = [];

    port.onMessage.addListener(async (msg) => {
      if (msg?.type === 'start') {
        filename = msg.filename || filename;
        mimeType = msg.mimeType || mimeType;
        parts = [];
      } else if (msg?.type === 'chunk' && typeof msg.data === 'string') {
        parts.push(base64ToBytes(msg.data));
      } else if (msg?.type === 'end') {
        const blob = new Blob(parts, { type: mimeType });
        parts = [];
        const staged = await nativeClient.stageFile(blob);
        if (!staged.url) {
          tgLog(`No se pudo pasar el vídeo de la página a TurboGet: ${staged.error}`);
          port.postMessage({ type: 'done', success: false, error: staged.error });
          return;
        }
        const res = await nativeClient.sendDownload({ url: staged.url, filename, category: 'video' });
        tgLog(res.success
          ? `Vídeo de la página enviado a TurboGet: ${filename} (${Math.round(blob.size / 1024)} KB)`
          : `TurboGet rechazó el vídeo de la página: ${res.error ?? 'sin detalle'}`);
        port.postMessage({ type: 'done', success: res.success, error: res.error });
      }
    });
  });
}

/**
 * The popup asked for page-only media: the tab itself has to read it. Asks the content script of
 * the active tab (or the given one) to grab its main video.
 */
export async function grabInTab(tabId?: number): Promise<{ success: boolean; error?: string }> {
  const id = tabId ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  if (!id) return { success: false, error: 'No hay pestaña activa' };
  try {
    const res = await chrome.tabs.sendMessage(id, { type: 'grab_page_video' });
    return res ?? { success: false, error: 'La página no respondió' };
  } catch (e) {
    return { success: false, error: (e as Error)?.message ?? String(e) };
  }
}
