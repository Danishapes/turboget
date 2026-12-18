import * as http from 'node:http';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { StagedFiles } from './staged-files.ts';

/**
 * Ports the bridge tries in order (the browser extension probes the same list).
 * Windows (Hyper-V / WSL / Docker) reserves random blocks of ports at every boot, and 49721 often
 * lands inside one ("listen EACCES"). The alternatives sit below the dynamic range 49152-65535,
 * where those reservations happen. Keep in sync with apps/extension/src/background/native-client.ts.
 */
export const BRIDGE_PORTS = [49721, 17621, 27621, 37621];

export interface WebSocketBridgeOptions {
  /** One fixed port (tests). Without it the bridge tries BRIDGE_PORTS. */
  port?: number;
  /** Folder for ws_auth.json and pending_queue (default ~/.turboget; tests use a temp folder). */
  configDir?: string;
  onAddDownload?: (data: any) => Promise<any>;
  /** The browser extension checked in (it pings every 30 s while the browser is open). */
  onExtensionPing?: () => void;
}

export class WebSocketBridge {
  private server: http.Server | null = null;
  public port = 49721;
  public token: string;
  private configDir: string;
  private options: WebSocketBridgeOptions;
  /** Bytes uploaded by the extension (media only the page can read), served back to the engine. */
  private staged = new StagedFiles();

  constructor(options: WebSocketBridgeOptions = {}) {
    this.options = options;
    this.port = options.port ?? 49721;
    this.token = crypto.randomBytes(32).toString('hex');
    this.configDir = options.configDir ?? path.join(os.homedir(), '.turboget');
  }

  /**
   * Starts HTTP/WebSocket server strictly on 127.0.0.1 and writes discovery token to user directory.
   */
  async start(): Promise<number> {
    const candidates = this.options.port !== undefined ? [this.options.port] : BRIDGE_PORTS;
    let lastError: unknown = null;
    for (const port of candidates) {
      try {
        this.port = await this.listenOn(port);
        // Discovery file: written only once we really own the port.
        fs.mkdirSync(this.configDir, { recursive: true });
        fs.writeFileSync(
          path.join(this.configDir, 'ws_auth.json'),
          JSON.stringify({ port: this.port, token: this.token, updatedAt: Date.now() }, null, 2),
          'utf-8'
        );
        return this.port;
      } catch (err) {
        lastError = err; // EACCES (reserved by Windows) or EADDRINUSE: try the next one
      }
    }
    throw lastError;
  }

  private listenOn(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.handleHttpRequest(req, res));
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        this.server = server;
        resolve((server.address() as { port: number }).port);
      });
    });
  }

  stop(): Promise<void> {
    this.staged.clear();
    return new Promise((resolve) => {
      if (this.server) {
        if (typeof (this.server as any).closeAllConnections === 'function') {
          (this.server as any).closeAllConnections();
        }
        this.server.close(() => resolve());
      } else {
        resolve();
      }
    });
  }

  private handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    // 1. Validate Host header to prevent DNS rebinding attacks
    const host = req.headers['host'] ?? '';
    const validHost = host.startsWith('127.0.0.1') || host.startsWith('localhost');
    if (!validHost) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden: Invalid Host header (DNS Rebinding Defense)');
      return;
    }

    // 2. Validate Origin header
    const origin = req.headers['origin'] ?? '';
    const isExtensionOrigin = origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://');
    if (origin && !isExtensionOrigin) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden: Invalid Origin header (CSRF Defense)');
      return;
    }

    // CORS headers for authorized extensions
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-TurboGet-Token');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);

    // 3. Health & Discovery Ping (Authorized extensions and localhost)
    if (url.pathname === '/api/ping') {
      if (isExtensionOrigin) this.options.onExtensionPing?.();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'pong',
        version: '1.0.0',
        channel: 'websocket_fallback',
        token: this.token,
      }));
      return;
    }

    // 4. Staged file for the engine. No token: the random 128-bit id is the secret, and the
    //    engine's request carries no Origin (a web page's would be rejected above).
    const stagedMatch = url.pathname.match(/^\/api\/staged\/([a-f0-9]{32})$/);
    if (stagedMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      this.staged.serve(stagedMatch[1], req, res);
      return;
    }

    // 5. Token Authentication for mutating operations (or extension origin)
    const queryToken = url.searchParams.get('token');
    const headerToken = req.headers['x-turboget-token'] || (req.headers['authorization']?.replace('Bearer ', ''));
    const providedToken = queryToken || headerToken;

    const isAuthorizedOrigin = origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://');
    if (!isAuthorizedOrigin && providedToken !== this.token) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: Invalid authentication token' }));
      return;
    }

    if (url.pathname === '/api/stage' && req.method === 'POST') {
      this.staged.receive(req, res, String(req.headers['content-type'] ?? ''));
      return;
    }

    if (url.pathname === '/api/add_download' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => (body += chunk.toString('utf-8')));
      req.on('end', async () => {
        try {
          const payload = JSON.parse(body);
          if (this.options.onAddDownload) {
            const result = await this.options.onAddDownload(payload);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, ...result }));
            return;
          }

          // Fallback: Queue download to disk
          const queueDir = path.join(this.configDir, 'pending_queue');
          fs.mkdirSync(queueDir, { recursive: true });
          const taskFile = path.join(queueDir, `ext-${Date.now()}.json`);
          fs.writeFileSync(taskFile, JSON.stringify(payload, null, 2), 'utf-8');

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, queued: true, id: `ext-${Date.now()}` }));
        } catch (e: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Endpoint not found' }));
  }
}
