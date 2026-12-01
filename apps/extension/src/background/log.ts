/**
 * Small diagnostic log kept in chrome.storage.local (last 100 lines), shown in the options page.
 * Without it, a download that silently went to the browser instead of TurboGet leaves no trace.
 */
const KEY = 'turboget_log';
const MAX = 100;
let pending: string[] = [];
let flushing: Promise<void> | null = null;

async function flush(): Promise<void> {
  while (pending.length) {
    const batch = pending;
    pending = [];
    const res = await chrome.storage.local.get(KEY);
    const lines: string[] = Array.isArray(res[KEY]) ? res[KEY] : [];
    await chrome.storage.local.set({ [KEY]: [...lines, ...batch].slice(-MAX) });
  }
}

function kick(): void {
  if (flushing || !pending.length) return;
  flushing = flush()
    .catch(() => {})
    .finally(() => {
      flushing = null;
      kick(); // lines logged while the last write was finishing
    });
}

export function tgLog(message: string): void {
  console.log('[TurboGet]', message);
  pending.push(`${new Date().toLocaleString()}  ${message}`);
  kick();
}

export const LOG_KEY = KEY;
