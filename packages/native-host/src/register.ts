import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const NATIVE_HOST_NAME = 'com.turboget.downloader';

/** Stable ID of the TurboGet extension (derived from the "key" in its manifest). */
export const EXTENSION_ID = 'hoffocghmhnfbdnmajdpkgbecconlofd';

/**
 * Per-user config folders (under ~/.config) of the Chromium-based browsers on Linux.
 * Each one reads native messaging hosts from <folder>/NativeMessagingHosts.
 * Keep in sync with scripts/linux/install.sh and uninstall.sh.
 */
export const LINUX_BROWSER_CONFIG_DIRS = [
  'google-chrome',
  'google-chrome-beta',
  'google-chrome-unstable',
  'chromium',
  'BraveSoftware/Brave-Browser',
  'microsoft-edge',
  'microsoft-edge-beta',
  'microsoft-edge-dev',
  'vivaldi',
  'opera',
];

function linuxConfigHome(): string {
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

/**
 * Writes the host manifest for every Chromium-based browser that has a profile on this
 * Linux user account. Google Chrome always gets one, because Opera and browsers installed
 * later also read it. Linux requires an absolute launcher path.
 */
export function writeLinuxNativeHost(launcherPath: string, extensionIds: string[] = []): string[] {
  const ids = new Set([EXTENSION_ID, ...extensionIds.filter((id) => id && id !== '*')]);
  const manifest = {
    name: NATIVE_HOST_NAME,
    description: 'TurboGet High-Performance Download Manager Native Host',
    path: path.resolve(launcherPath),
    type: 'stdio',
    allowed_origins: Array.from(ids).map((id) => `chrome-extension://${id}/`),
  };
  const configHome = linuxConfigHome();
  const written: string[] = [];
  for (const browserDir of LINUX_BROWSER_CONFIG_DIRS) {
    const root = path.join(configHome, browserDir);
    if (browserDir !== 'google-chrome' && !fs.existsSync(root)) continue;
    try {
      const hostsDir = path.join(root, 'NativeMessagingHosts');
      fs.mkdirSync(hostsDir, { recursive: true });
      const file = path.join(hostsDir, `${NATIVE_HOST_NAME}.json`);
      fs.writeFileSync(file, JSON.stringify(manifest, null, 2), 'utf-8');
      written.push(file);
    } catch {
      // read-only or foreign-owned profile: skip that browser
    }
  }
  return written;
}

/** True when at least one Linux browser has the TurboGet host manifest. */
export function isLinuxNativeHostRegistered(): boolean {
  const configHome = linuxConfigHome();
  return LINUX_BROWSER_CONFIG_DIRS.some((dir) =>
    fs.existsSync(path.join(configHome, dir, 'NativeMessagingHosts', `${NATIVE_HOST_NAME}.json`))
  );
}

export function registerNativeHost(
  customExtensionIds: string[] = [],
  hostScriptPath?: string
): { manifestPath: string; success: boolean } {
  const hostDir = path.join(os.homedir(), '.turboget', 'native-host');
  fs.mkdirSync(hostDir, { recursive: true });

  const isWindows = process.platform === 'win32';
  const nodeExe = process.execPath;
  const hostJsPath = hostScriptPath ?? path.resolve(__dirname, 'host.mjs');
  // Inside Electron the executable only behaves like Node with this variable set.
  const runAsNode = Boolean(process.versions.electron);

  // Discover extension IDs from Chrome/Edge preferences if available
  const discoveredIds = new Set<string>([
    EXTENSION_ID,
    ...customExtensionIds.filter((id) => id && id !== '*'),
  ]);

  try {
    const localAppData = process.env.LOCALAPPDATA || '';
    const chromeDir = path.join(localAppData, 'Google', 'Chrome', 'User Data');
    if (fs.existsSync(chromeDir)) {
      const entries = fs.readdirSync(chromeDir);
      for (const entry of entries) {
        for (const prefFile of ['Secure Preferences', 'Preferences']) {
          const prefPath = path.join(chromeDir, entry, prefFile);
          if (fs.existsSync(prefPath)) {
            try {
              const content = JSON.parse(fs.readFileSync(prefPath, 'utf-8'));
              const exts = content?.extensions?.settings || {};
              for (const [id, val] of Object.entries<any>(exts)) {
                if (val?.manifest?.name?.includes('TurboGet') || val?.path?.toLowerCase()?.includes('turboget')) {
                  discoveredIds.add(id);
                }
              }
            } catch {}
          }
        }
      }
    }
  } catch {}

  // Create wrapper script for Windows or Unix
  let launcherPath: string;
  if (isWindows) {
    launcherPath = path.join(hostDir, 'turboget-host.cmd');
    const batchContent =
      `@echo off\r\n${runAsNode ? 'set ELECTRON_RUN_AS_NODE=1\r\n' : ''}"${nodeExe}" "${hostJsPath}" %*\r\n`;
    fs.writeFileSync(launcherPath, batchContent, 'utf-8');
  } else {
    launcherPath = path.join(hostDir, 'turboget-host.sh');
    const shContent =
      `#!/bin/sh\n${runAsNode ? 'export ELECTRON_RUN_AS_NODE=1\n' : ''}exec "${nodeExe}" "${hostJsPath}" "$@"\n`;
    fs.writeFileSync(launcherPath, shContent, { mode: 0o755 });
  }

  // Chrome Native Messaging strictly requires: "chrome-extension://<EXTENSION_ID>/"
  const allowedOrigins = Array.from(discoveredIds).map((id) => `chrome-extension://${id}/`);

  const manifest = {
    name: NATIVE_HOST_NAME,
    description: 'TurboGet High-Performance Download Manager Native Host',
    path: launcherPath,
    type: 'stdio',
    allowed_origins: allowedOrigins,
  };

  const manifestPath = path.join(hostDir, `${NATIVE_HOST_NAME}.json`);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

  // Register in OS
  if (isWindows) {
    const registryKeys = [
      `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
      `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
      `HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
      `HKCU\\Software\\Opera Software\\Opera Stable\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
    ];

    for (const regKey of registryKeys) {
      try {
        execSync(`reg add "${regKey}" /ve /t REG_SZ /d "${manifestPath}" /f`, { stdio: 'ignore' });
      } catch (err) {
        // Silently continue for browsers not installed
      }
    }
  } else if (process.platform === 'darwin') {
    const chromeDir = path.join(os.homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts');
    fs.mkdirSync(chromeDir, { recursive: true });
    fs.copyFileSync(manifestPath, path.join(chromeDir, `${NATIVE_HOST_NAME}.json`));
  } else {
    writeLinuxNativeHost(launcherPath, Array.from(discoveredIds));
  }

  return { manifestPath, success: true };
}

// Direct execution from CLI if run directly
if (process.argv[1] && (process.argv[1].endsWith('register.ts') || process.argv[1].endsWith('register.mjs') || process.argv[1].endsWith('register.js'))) {
  const res = registerNativeHost();
  console.log(`[Native Host] Registered successfully at: ${res.manifestPath}`);
}

