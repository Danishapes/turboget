import { tgLog } from './log.ts';

/**
 * The extension is loaded unpacked from TurboGet's install folder. Chrome never notices when the
 * installer replaces those files: the old code keeps running until someone reloads it by hand.
 * So: watch our own manifest on disk and reload when its version changes, then put the new
 * content script into the tabs that are already open (their old one is cut off by the reload).
 */
const ALARM = 'turboget_self_update';

export function setupSelfUpdate(): void {
  const running = chrome.runtime.getManifest().version;
  let seen = '';

  chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== ALARM) return;
    const onDisk = await diskVersion();
    if (!onDisk || onDisk === running) {
      seen = '';
      return;
    }
    // Same new version twice in a row: the installer is done copying files.
    if (seen === onDisk) {
      tgLog(`Extensión actualizada en disco (${running} → ${onDisk}): recargando`);
      chrome.runtime.reload();
    }
    seen = onDisk;
  });

  chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'update' || details.reason === 'install') void injectIntoOpenTabs();
  });
}

async function diskVersion(): Promise<string> {
  try {
    const res = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    return String((await res.json())?.version ?? '');
  } catch {
    return '';
  }
}

/** Content script for tabs opened before this version started (Chrome only adds it to new loads). */
async function injectIntoOpenTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  for (const tab of tabs) {
    if (!tab.id || tab.discarded) continue;
    chrome.scripting
      .executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['dist/content.js'] })
      .catch(() => {}); // Web Store, PDF viewer, error pages...: not scriptable
  }
}
