import { extensionAlive, sendToExtension } from './messaging.ts';
// Media that only the page itself can read. WhatsApp Web decrypts statuses and chat videos inside
// the tab and plays them from its service worker ("/stream/video?key=..."): that URL means nothing
// to yt-dlp or to TurboGet. So the content script reads the bytes here and hands them over.

/** Same name as PAGE_UPLOAD_PORT in background/page-upload.ts. */
const PAGE_UPLOAD_PORT = 'turboget-page-upload';
/** Bytes per message to the background (sent as base64: runtime messages are JSON only). */
const CHUNK_BYTES = 3 * 1024 * 1024;

export function isPageOnlySite(): boolean {
  return window.location.hostname === 'web.whatsapp.com';
}

function videoSrc(video: HTMLVideoElement): string {
  return video.currentSrc || video.src || video.querySelector('source')?.src || '';
}

/** "WhatsApp estado 2026-12-05 14-03-22.mp4" (the page has no title worth using). */
export function pageOnlyFilename(video: HTMLVideoElement): string {
  const kind = /status(@|%40)broadcast/i.test(videoSrc(video)) ? 'estado' : 'video';
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  return `WhatsApp ${kind} ${stamp}.mp4`;
}

/** Reads a response body, reporting each piece's size. */
async function readBody(res: Response, onBytes: (n: number) => void): Promise<Blob> {
  if (!res.body) return res.blob();
  const reader = res.body.getReader();
  const parts: BlobPart[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes(value.length);
  }
  return new Blob(parts);
}

/**
 * Reads the whole file behind the video. The page's service worker may answer in ranges (206),
 * like it does for the player: keep asking for the rest until the declared size is reached.
 */
async function readWholeMedia(src: string, onProgress: (pct: number) => void): Promise<Blob> {
  let got = 0;
  let total = 0;
  const tick = (n: number) => {
    got += n;
    if (total > 0) onProgress(Math.min(99, Math.round((got / total) * 100)));
  };

  let res = await fetch(src, { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const mimeType = (res.headers.get('content-type') || 'video/mp4').split(';')[0].trim();
  // Without the site's service worker, WhatsApp's server answers with its HTML page instead.
  if (!/^(video|audio)\/|octet-stream/i.test(mimeType)) throw new Error(`la página devolvió ${mimeType} en vez de un vídeo`);

  if (res.status !== 206) {
    total = Number(res.headers.get('content-length')) || 0;
    return new Blob([await readBody(res, tick)], { type: mimeType });
  }

  const parts: Blob[] = [];
  for (let guard = 0; guard < 10000; guard++) {
    const range = res.headers.get('content-range')?.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/);
    if (range && range[3] !== '*') total = Number(range[3]);
    const body = await readBody(res, tick);
    parts.push(body);
    const next = range ? Number(range[2]) + 1 : got;
    if (body.size === 0 || (total > 0 && next >= total) || (!total && !range)) break;
    res = await fetch(src, { credentials: 'include', headers: { Range: `bytes=${next}-` } });
    if (res.status !== 206) throw new Error(`HTTP ${res.status} al pedir el resto del vídeo`);
  }
  return new Blob(parts, { type: mimeType });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Sends the bytes to the background, which uploads them to TurboGet and queues the download. */
async function handOver(blob: Blob, filename: string): Promise<{ success: boolean; error?: string }> {
  if (!extensionAlive()) return { success: false, error: 'La extensión se recargó: recarga la página' };
  const port = chrome.runtime.connect({ name: PAGE_UPLOAD_PORT });
  const answer = new Promise<{ success: boolean; error?: string }>((resolve) => {
    port.onMessage.addListener((msg) => {
      if (msg?.type === 'done') resolve({ success: Boolean(msg.success), error: msg.error });
    });
    port.onDisconnect.addListener(() => resolve({ success: false, error: 'Se cortó la conexión con la extensión' }));
  });

  port.postMessage({ type: 'start', filename, mimeType: blob.type || 'video/mp4' });
  for (let at = 0; at < blob.size; at += CHUNK_BYTES) {
    port.postMessage({ type: 'chunk', data: await blobToBase64(blob.slice(at, at + CHUNK_BYTES)) });
  }
  port.postMessage({ type: 'end' });

  const result = await answer;
  port.disconnect();
  return result;
}

/** Reads the video inside the page and sends it to TurboGet. `onStatus` gets short texts for the button. */
export async function grabPageVideo(
  video: HTMLVideoElement | null,
  onStatus: (text: string) => void = () => {}
): Promise<{ success: boolean; error?: string }> {
  const src = video ? videoSrc(video) : '';
  if (!video || !src) return { success: false, error: 'No hay ningún vídeo reproduciéndose' };

  const progress = (pct: number) => onStatus(`Copiando vídeo… ${pct}%`);
  let blob: Blob | null = null;
  onStatus('Copiando vídeo…');
  try {
    blob = await readWholeMedia(src, progress);
  } catch (e) {
    logToExtension(`WhatsApp: lectura directa falló (${errText(e)}), probando desde la página`);
  }
  if (!blob || blob.size === 0) {
    try {
      blob = await readInMainWorld(src, progress);
    } catch (e) {
      // A MediaSource blob (video streamed in pieces) cannot be fetched at all.
      const error = src.startsWith('blob:') ? 'Este vídeo se reproduce por trozos y no se puede copiar' : errText(e);
      logToExtension(`WhatsApp: no se pudo copiar el vídeo: ${error} (${src.slice(0, 80)})`);
      return { success: false, error };
    }
  }
  if (blob.size === 0) return { success: false, error: 'El vídeo llegó vacío' };

  try {
    onStatus('Enviando a TurboGet…');
    const res = await handOver(blob, pageOnlyFilename(video));
    if (!res.success) logToExtension(`WhatsApp: TurboGet no aceptó el vídeo: ${res.error}`);
    return res;
  } catch (e) {
    logToExtension(`WhatsApp: fallo al enviar a TurboGet: ${errText(e)}`);
    return { success: false, error: errText(e) };
  }
}

function errText(e: unknown): string {
  return (e as Error)?.message ?? String(e);
}

/** Writes to the extension's diagnostic log (options page), where failures inside the page leave a trace. */
function logToExtension(text: string): void {
  sendToExtension({ type: 'tg_log', text });
}

/**
 * Has the background run the read inside the page itself (main world), where requests go through
 * the site's service worker like its player's; the bytes come back by window.postMessage.
 */
function readInMainWorld(src: string, onProgress: (pct: number) => void): Promise<Blob> {
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise<Blob>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('la página tardó demasiado en dar el vídeo')), 10 * 60 * 1000);
    function finish(result: Blob | Error) {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      if (result instanceof Blob) resolve(result);
      else reject(result);
    }
    function onMessage(e: MessageEvent) {
      const data = e.data;
      if (e.source !== window || !data || data.__turbogetGrab !== nonce) return;
      if (typeof data.progress === 'number') onProgress(data.progress);
      if (!data.done) return;
      // Duck-typed: the Blob was created in the page's world, not in this one.
      if (data.blob && typeof data.blob.arrayBuffer === 'function') finish(new Blob([data.blob], { type: data.blob.type }));
      else finish(new Error(data.error || 'la página no devolvió el vídeo'));
    }
    window.addEventListener('message', onMessage);
    sendToExtension({ type: 'grab_in_main_world', src, nonce }, (res, error) => {
      if (error || !res?.ok) {
        finish(new Error(res?.error || error || 'no se pudo leer desde la página'));
      }
    });
  });
}
