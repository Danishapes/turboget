/**
 * Messages from the page script to the extension that can never throw.
 *
 * When the extension reloads (update, or reloaded by hand) the copy of this script already in open
 * tabs is cut off: chrome.runtime.id disappears and chrome.runtime.sendMessage throws
 * "Extension context invalidated" synchronously, which a .catch() on the promise does not stop.
 * Video events (play, loadedmetadata) keep firing in those tabs, so every call goes through here.
 */
export function extensionAlive(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

/** Sends a message; the callback gets the answer, or undefined plus an error text if there is none. */
export function sendToExtension(message: unknown, callback?: (response: any, error?: string) => void): void {
  if (!extensionAlive()) {
    callback?.(undefined, 'la extensión se recargó: recarga la página');
    return;
  }
  try {
    chrome.runtime.sendMessage(message, (response) => {
      // Reading lastError marks it handled (no "Unchecked runtime.lastError" in the console).
      const error = chrome.runtime.lastError?.message;
      callback?.(response, error);
    });
  } catch (e) {
    callback?.(undefined, (e as Error)?.message ?? String(e));
  }
}
