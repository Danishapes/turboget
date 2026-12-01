#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as net from 'node:net';
import { spawn } from 'node:child_process';
import { NativeMessagingProtocol } from './native-protocol.ts';

const protocol = new NativeMessagingProtocol();
const IPC_SOCKET_NAME = process.platform === 'win32'
  ? '\\\\.\\pipe\\turboget-ipc'
  : path.join(os.tmpdir(), 'turboget-ipc.sock');

function sendResponse(response: unknown): void {
  const framed = NativeMessagingProtocol.formatMessage(response);
  process.stdout.write(framed);
}

/**
 * Starts the desktop app. The packaged host runs as TurboGet.exe in Node mode, so the same
 * executable without ELECTRON_RUN_AS_NODE opens the normal app.
 */
function launchTurboGet(): void {
  if (!process.versions.electron) return; // dev host under plain Node: nothing to launch
  try {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    // Linux install: the "turboget" shell launcher next to the binary adds --no-sandbox when
    // the kernel blocks Chromium's sandbox, so start the app through it.
    const linuxLauncher = path.join(path.dirname(process.execPath), 'turboget');
    const target =
      process.platform === 'linux' && linuxLauncher !== process.execPath && fs.existsSync(linuxLauncher)
        ? linuxLauncher
        : process.execPath;
    spawn(target, [], { detached: true, stdio: 'ignore', env, windowsHide: false }).unref();
  } catch {
    // the download stays queued until the user opens TurboGet
  }
}

/**
 * Forwards message to Electron TurboGet app via Named Pipe (Windows) or Unix Socket.
 */
/** Saves the message for the app to pick up (it polls this folder) and opens the app if needed. */
function queueForApp(message: any, launch: boolean): { success: boolean; queued?: boolean; message?: string; error?: string } {
  try {
    const queueDir = path.join(os.homedir(), '.turboget', 'pending_queue');
    fs.mkdirSync(queueDir, { recursive: true });
    const filePath = path.join(queueDir, `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(message, null, 2), 'utf-8');
    if (launch && message?.action === 'add_download') launchTurboGet();
    return { success: true, queued: true, message: 'Abriendo TurboGet para iniciar la descarga' };
  } catch {
    return { success: false, error: 'No se pudo conectar a TurboGet ni encolar la descarga' };
  }
}

async function forwardToTurboGet(message: any): Promise<any> {
  return new Promise((resolve) => {
    let connected = false;
    let done = false;
    const finish = (res: any) => {
      if (done) return;
      done = true;
      resolve(res);
    };
    const client = net.createConnection(IPC_SOCKET_NAME, () => {
      connected = true;
      client.write(JSON.stringify(message) + '\n');
    });

    let data = '';
    client.on('data', (chunk) => {
      data += chunk.toString('utf-8');
      if (data.includes('\n')) {
        try {
          finish(JSON.parse(data.trim()));
        } catch {
          finish({ success: true, forwarded: true });
        }
        client.end();
      }
    });

    client.on('error', () => {
      // Desktop app not open: queue the download and open TurboGet so it starts right away.
      finish(queueForApp(message, true));
    });

    client.setTimeout(2000, () => {
      client.destroy();
      // Connected and sent, but slow to answer: the app has the message. Never connected: the pipe
      // is stuck, so hand it over through the pending folder instead of pretending it arrived.
      finish(connected ? { success: true, timeout: true } : queueForApp(message, false));
    });
  });
}

process.stdin.on('data', async (chunk: Buffer) => {
  const messages = protocol.feed(chunk);
  for (const msg of messages) {
    const message = msg as { action: string; payload?: any; id?: string };

    if (!message || typeof message !== 'object') continue;

    if (message.action === 'ping') {
      sendResponse({
        action: 'pong',
        version: '1.0.0',
        appInstalled: true,
        platform: process.platform,
        timestamp: Date.now(),
      });
      continue;
    }

    if (message.action === 'add_download') {
      const result = await forwardToTurboGet(message);
      sendResponse({
        action: 'download_added',
        id: message.id,
        ...result,
      });
      continue;
    }

    if (message.action === 'get_status') {
      const result = await forwardToTurboGet(message);
      sendResponse({
        action: 'status_response',
        ...result,
      });
      continue;
    }

    // Default fallback
    sendResponse({
      action: 'unknown_action',
      received: message.action,
    });
  }
});

process.stdin.on('end', () => {
  process.exit(0);
});

// Prevent unhandled errors from breaking stdio
process.on('uncaughtException', (err) => {
  console.error('Native host exception:', err);
});
