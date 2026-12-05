import { tgLog } from './log.ts';

/** fetch() that gives up instead of hanging (a frozen app must not block the browser's download). */
async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 3000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface NativeHostResponse {
  action: string;
  success?: boolean;
  version?: string;
  channel?: string;
  id?: string;
  error?: string;
  queued?: boolean;
}

/**
 * Talks to the TurboGet desktop app.
 *
 * Primary channel: the local HTTP bridge on 127.0.0.1 (lives inside the app, no extra process).
 * Fallback: one-shot native messages. We never keep a persistent native port open, because that
 * keeps a TurboGet.exe process alive forever and blocks updates of the app.
 */
export class NativeMessagingClient {
  public static readonly HOST_NAME = 'com.turboget.downloader';
  public isConnected = false;
  public activeChannel: 'native' | 'websocket' | 'disconnected' = 'disconnected';
  private listeners: Array<(status: boolean) => void> = [];
  /** Same list as BRIDGE_PORTS in packages/native-host/src/ws-bridge.ts. */
  private static readonly BRIDGE_PORTS = [49721, 17621, 27621, 37621];
  private wsPort = 49721;
  private wsToken = '';

  constructor() {
    this.initKeepAlive();
    void this.tryFallback();
  }

  onStatusChange(listener: (connected: boolean) => void): () => void {
    this.listeners.push(listener);
    listener(this.isConnected);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notify(status: boolean): void {
    this.isConnected = status;
    this.listeners.forEach((l) => l(status));
  }

  /**
   * Re-checks the connection periodically (the app may be started or closed at any time).
   * Only the cheap HTTP ping: a native ping starts a whole TurboGet process every time, which
   * every 30 s while the app is closed only wastes memory. Downloads still use the native host.
   */
  private initKeepAlive(): void {
    chrome.alarms.create('turboget_keepalive', { periodInMinutes: 0.5 });
    chrome.alarms.onAlarm.addListener(async (alarm) => {
      if (alarm.name !== 'turboget_keepalive') return;
      const ok = await this.pingHttp();
      if (ok !== this.isConnected || (ok && this.activeChannel !== 'websocket')) {
        this.activeChannel = ok ? 'websocket' : 'disconnected';
        this.notify(ok);
      }
    });
  }

  /** Kept for compatibility with older callers. */
  connect(): void {
    void this.tryFallback();
  }

  /** Finds the app's HTTP bridge: the last port that worked first, then the rest of the list. */
  private async pingHttp(): Promise<boolean> {
    const ports = [this.wsPort, ...NativeMessagingClient.BRIDGE_PORTS.filter((p) => p !== this.wsPort)];
    for (const port of ports) {
      if (await this.pingPort(port)) {
        this.wsPort = port;
        return true;
      }
    }
    return false;
  }

  private async pingPort(port: number): Promise<boolean> {
    try {
      const extId = chrome.runtime?.id || '';
      const res = await fetchWithTimeout(`http://127.0.0.1:${port}/api/ping?extId=${encodeURIComponent(extId)}`, {}, 1500);
      if (!res.ok) return false;
      const data = await res.json().catch(() => ({}));
      if (data?.status !== 'pong') return false; // some other program on that port
      if (data.token) this.wsToken = data.token;
      return true;
    } catch {
      return false;
    }
  }

  private sendNative(message: Record<string, unknown>, timeoutMs = 20000): Promise<NativeHostResponse | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        tgLog(`Host nativo: sin respuesta en ${timeoutMs / 1000} s (${String(message.action)})`);
        resolve(null);
      }, timeoutMs);
      try {
        chrome.runtime.sendNativeMessage(NativeMessagingClient.HOST_NAME, message, (response) => {
          clearTimeout(timer);
          const err = chrome.runtime.lastError;
          if (err || !response) {
            tgLog(`Host nativo falló (${String(message.action)}): ${err?.message ?? 'respuesta vacía'}`);
            resolve(null);
          } else resolve(response as NativeHostResponse);
        });
      } catch (e) {
        clearTimeout(timer);
        tgLog(`Host nativo: excepción ${(e as Error)?.message ?? e}`);
        resolve(null);
      }
    });
  }

  /** Detects which channel is available (HTTP bridge first, then native host). */
  public async tryFallback(): Promise<void> {
    if (await this.pingHttp()) {
      this.activeChannel = 'websocket';
      this.notify(true);
      return;
    }
    const pong = await this.sendNative({ action: 'ping' });
    if (pong?.action === 'pong') {
      this.activeChannel = 'native';
      this.notify(true);
      return;
    }
    this.activeChannel = 'disconnected';
    this.notify(false);
  }

  /** Sends a captured download task to TurboGet desktop app. */
  async sendDownload(downloadData: {
    url: string;
    filename?: string;
    referer?: string;
    referrer?: string;
    cookies?: string;
    userAgent?: string;
    fileSize?: number;
    format?: string;
    category?: string;
  }): Promise<{ success: boolean; queued?: boolean; error?: string }> {
    // 1. Local HTTP bridge (only when the app answers at all: avoids a second slow attempt)
    const appUp = await this.pingHttp();
    if (appUp) {
      try {
        const res = await fetchWithTimeout(
          `http://127.0.0.1:${this.wsPort}/api/add_download`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-TurboGet-Token': this.wsToken },
            body: JSON.stringify(downloadData),
          },
          5000
        );
        if (res.ok) {
          this.activeChannel = 'websocket';
          this.notify(true);
          return { success: true, queued: true };
        }
        tgLog(`Puente HTTP rechazó la descarga: HTTP ${res.status}`);
      } catch (e) {
        tgLog(`Puente HTTP falló: ${(e as Error)?.message ?? e}`);
      }
    }

    // 2. One-shot native message (also queues the download if the app is closed)
    const reply = await this.sendNative({
      action: 'add_download',
      id: `req-${Date.now()}`,
      payload: downloadData,
    });
    if (reply) {
      this.activeChannel = 'native';
      this.notify(true);
      if (reply.success === false) tgLog(`Host nativo rechazó la descarga: ${reply.error ?? 'sin detalle'}`);
      return { success: reply.success ?? true, queued: reply.queued, error: reply.error };
    }

    this.notify(false);
    return { success: false, error: 'TurboGet no está abierto' };
  }

  /**
   * Uploads bytes to the app (media only the page can read, e.g. WhatsApp Web) and returns the
   * local URL the app serves them at, ready for sendDownload. Needs the HTTP bridge: the native
   * host cannot carry big files.
   */
  async stageFile(data: Blob): Promise<{ url?: string; error?: string }> {
    if (!(await this.pingHttp())) return { error: 'TurboGet no está abierto' };
    try {
      const res = await fetchWithTimeout(
        `http://127.0.0.1:${this.wsPort}/api/stage`,
        {
          method: 'POST',
          headers: { 'Content-Type': data.type || 'application/octet-stream', 'X-TurboGet-Token': this.wsToken },
          body: data,
        },
        120000
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.path) return { error: body?.error || `HTTP ${res.status}` };
      return { url: `http://127.0.0.1:${this.wsPort}${body.path}` };
    } catch (e) {
      return { error: (e as Error)?.message ?? String(e) };
    }
  }

  async sendAddDownload(downloadData: any): Promise<{ success: boolean; queued?: boolean; error?: string }> {
    return this.sendDownload(downloadData);
  }
}
