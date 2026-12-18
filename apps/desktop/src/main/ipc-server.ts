import * as net from 'node:net';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs';
import type { BrowserWindow } from 'electron';
import type { DownloadEngine } from '@turboget/engine';
import { WebSocketBridge } from '@turboget/native-host';

export class DesktopIpcServer {
  private server: net.Server | null = null;
  private wsBridge: WebSocketBridge | null = null;
  private wsBridgeStarted = false;
  private queuePollTimer: NodeJS.Timeout | null = null;
  private clientSockets = new Set<net.Socket>();
  private pipePath: string;
  private engine: DownloadEngine;
  private getMainWindow: () => BrowserWindow | null;
  private onExternalDownload: (data: any) => { success: boolean; id?: string; error?: string };
  private configDir: string;
  private bridgePortOverride?: number;
  /** When the browser extension last reached TurboGet (0 = not since TurboGet started). */
  public lastExtensionContact = 0;

  /**
   * `options` exist for tests: a private pipe, port and folder, so a test run never talks to
   * (or steals the discovery token / pending downloads of) a TurboGet that is open on the PC.
   */
  constructor(
    engine: DownloadEngine,
    getMainWindow: () => BrowserWindow | null,
    onExternalDownload: (data: any) => { success: boolean; id?: string; error?: string },
    options: { pipePath?: string; configDir?: string; bridgePort?: number } = {}
  ) {
    this.engine = engine;
    this.getMainWindow = getMainWindow;
    this.onExternalDownload = onExternalDownload;
    this.pipePath = options.pipePath ?? (process.platform === 'win32'
      ? '\\\\.\\pipe\\turboget-ipc'
      : path.join(os.tmpdir(), 'turboget-ipc.sock'));
    this.configDir = options.configDir ?? path.join(os.homedir(), '.turboget');
    this.bridgePortOverride = options.bridgePort;
  }

  public async start(): Promise<void> {
    // 1. Clean existing unix socket file if leftover
    if (process.platform !== 'win32' && fs.existsSync(this.pipePath)) {
      try {
        fs.unlinkSync(this.pipePath);
      } catch {}
    }

    // 2. Start Named Pipe / Unix Domain Socket Server
    this.server = net.createServer((socket) => {
      this.clientSockets.add(socket);
      socket.on('close', () => this.clientSockets.delete(socket));
      let buffer = '';

      socket.on('data', async (chunk) => {
        buffer += chunk.toString('utf-8');
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const msg = JSON.parse(line);
            const response = await this.handleMessage(msg);
            socket.write(JSON.stringify(response) + '\n');
          } catch (e: any) {
            socket.write(JSON.stringify({ success: false, error: e.message }) + '\n');
          }
        }
      });

      socket.on('error', () => {
        // Silent error handle for disconnected clients
      });
    });

    this.server.on('error', (err: any) => {
      if (err.code === 'EADDRINUSE') {
        console.warn(`[IPC Server] Named pipe ${this.pipePath} already in use. Running in secondary/fallback mode.`);
      } else {
        console.error('[IPC Server] Named pipe error:', err);
      }
    });

    await new Promise<void>((resolve) => {
      this.server!.once('error', () => {
        resolve();
      });

      try {
        this.server!.listen(this.pipePath, () => {
          resolve();
        });
      } catch {
        resolve();
      }
    });

    // 3. Start fallback WebSocket Bridge
    try {
      // No fixed port: the bridge tries BRIDGE_PORTS (49721 is often reserved by Windows).
      this.wsBridge = new WebSocketBridge({
        port: this.bridgePortOverride,
        configDir: this.configDir,
        onAddDownload: async (payload: any) => {
          this.lastExtensionContact = Date.now();
          return this.handleAddDownload(payload);
        },
        onExtensionPing: () => {
          this.lastExtensionContact = Date.now();
        },
      });
      await this.wsBridge.start();
      this.wsBridgeStarted = true;
    } catch (e) {
      // Not fatal: the extension then reaches the app through the native host.
      console.warn('Fallback WebSocket bridge failed to bind port:', e);
    }

    // 4. Ingest any pending downloads queued while desktop was closed
    this.processPendingQueue();
    this.queuePollTimer = setInterval(() => this.processPendingQueue(), 3000);
    this.queuePollTimer.unref();
  }

  /** Port the HTTP bridge for the browser extension listens on (null if it could not start). */
  public get bridgePort(): number | null {
    return this.wsBridgeStarted && this.wsBridge ? this.wsBridge.port : null;
  }

  public async stop(): Promise<void> {
    if (this.queuePollTimer) clearInterval(this.queuePollTimer);
    for (const socket of this.clientSockets) {
      try {
        socket.destroy();
      } catch {}
    }
    this.clientSockets.clear();
    if (this.wsBridge) await this.wsBridge.stop();
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    }
    if (process.platform !== 'win32' && fs.existsSync(this.pipePath)) {
      try {
        fs.unlinkSync(this.pipePath);
      } catch {}
    }
  }

  private async handleMessage(msg: any): Promise<any> {
    if (!msg || typeof msg !== 'object') {
      return { success: false, error: 'Invalid payload' };
    }

    if (msg.action === 'ping') {
      this.lastExtensionContact = Date.now(); // the native host relays the extension's ping
      return {
        action: 'pong',
        version: '1.0.0',
        platform: process.platform,
        pid: process.pid,
      };
    }

    if (msg.action === 'add_download') {
      return this.handleAddDownload(msg.payload || msg);
    }

    if (msg.action === 'get_status') {
      const tasks = this.engine.getAllTasks();
      return {
        action: 'status_response',
        activeCount: tasks.filter((t) => t.status === 'downloading').length,
        totalTasks: tasks.length,
      };
    }

    return { success: false, error: 'Unknown action' };
  }

  private handleAddDownload(data: any): { success: boolean; id?: string; error?: string } {
    try {
      return this.onExternalDownload(data);
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  }

  private processPendingQueue(): void {
    try {
      const queueDir = path.join(this.configDir, 'pending_queue');
      if (!fs.existsSync(queueDir)) return;

      const files = fs.readdirSync(queueDir).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        const filePath = path.join(queueDir, file);
        try {
          const content = fs.readFileSync(filePath, 'utf-8');
          const payload = JSON.parse(content);
          this.handleAddDownload(payload.payload || payload);
          fs.unlinkSync(filePath);
        } catch {
          // If file is locked or malformed, continue
        }
      }
    } catch {}
  }
}
