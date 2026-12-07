/**
 * Runs INSIDE the page (world: 'MAIN', via chrome.scripting), where every request goes through the
 * site's own service worker exactly like its video player's. Used when the content script's own
 * fetch does not get the media (WhatsApp Web decrypts it in that service worker).
 *
 * Must be self-contained: Chrome serialises the function's source, so no imports or outer
 * variables. Sends the result to the content script with window.postMessage:
 *   {__turbogetGrab: nonce, progress}  …  {__turbogetGrab: nonce, done: true, blob} | {…, error}
 */
export async function mainWorldGrab(src: string, nonce: string): Promise<void> {
  const post = (data: Record<string, unknown>) =>
    window.postMessage({ __turbogetGrab: nonce, ...data }, window.location.origin);

  try {
    const parts: Blob[] = [];
    let got = 0;
    let total = 0;
    let mimeType = '';
    let headers: Record<string, string> = {};

    for (let guard = 0; guard < 10000; guard++) {
      const res = await fetch(src, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!mimeType) mimeType = (res.headers.get('content-type') || '').split(';')[0].trim();
      if (mimeType && !/^(video|audio)\/|octet-stream/i.test(mimeType)) {
        throw new Error(`la página devolvió ${mimeType} en vez de un vídeo`);
      }

      const range = res.headers.get('content-range')?.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/);
      if (res.status === 206 && range && range[3] !== '*') total = Number(range[3]);
      else if (res.status !== 206) total = Number(res.headers.get('content-length')) || 0;

      const reader = res.body!.getReader();
      let bodySize = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(new Blob([value]));
        bodySize += value.length;
        got += value.length;
        if (total > 0) post({ progress: Math.min(99, Math.round((got / total) * 100)) });
      }

      if (res.status !== 206 || bodySize === 0) break;
      const next = range ? Number(range[2]) + 1 : got;
      if (!range || (total > 0 && next >= total)) break;
      headers = { Range: `bytes=${next}-` };
    }

    post({ done: true, blob: new Blob(parts, { type: mimeType || 'video/mp4' }) });
  } catch (e) {
    post({ done: true, error: (e as Error)?.message ?? String(e) });
  }
}
