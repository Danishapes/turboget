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
  const mimeType = (res.headers.get('content-type') || 'video/mp4').split(';')[0];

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

  let blob: Blob;
  try {
    onStatus('Copiando vídeo…');
    blob = await readWholeMedia(src, (pct) => onStatus(`Copiando vídeo… ${pct}%`));
  } catch (e) {
    // A MediaSource blob (video streamed in pieces) cannot be fetched at all.
    if (src.startsWith('blob:')) return { success: false, error: 'Este vídeo se reproduce por trozos y no se puede copiar' };
    return { success: false, error: (e as Error)?.message ?? String(e) };
  }
  if (blob.size === 0) return { success: false, error: 'El vídeo llegó vacío' };

  try {
    onStatus('Enviando a TurboGet…');
    return await handOver(blob, pageOnlyFilename(video));
  } catch (e) {
    return { success: false, error: (e as Error)?.message ?? String(e) };
  }
}
