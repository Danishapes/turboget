import * as http from 'node:http';
import * as https from 'node:https';
import * as tls from 'node:tls';
import * as crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

// ---------------------------------------------------------------------------
// Proxy support (HTTP proxies; HTTPS targets go through a CONNECT tunnel)
// ---------------------------------------------------------------------------

export interface ProxyConfig {
  host: string;
  port: number;
  username?: string;
  password?: string;
}

let activeProxy: ProxyConfig | null = null;
let tunnelAgent: https.Agent | null = null;

/** Parses "host:port", "http://host:port" or "http://user:pass@host:port". */
export function parseProxyUrl(raw: string | null | undefined): ProxyConfig | null {
  if (!raw || !raw.trim()) return null;
  let text = raw.trim();
  // "http=host:port;https=host:port" (Windows style): use the https/http entry
  if (text.includes('=')) {
    const parts = Object.fromEntries(text.split(';').map((p) => p.split('=') as [string, string]));
    text = parts['https'] || parts['http'] || Object.values(parts)[0] || '';
  }
  if (!/^[a-z]+:\/\//i.test(text)) text = 'http://' + text;
  try {
    const u = new URL(text);
    if (!u.hostname) return null;
    return {
      host: u.hostname,
      port: u.port ? parseInt(u.port, 10) : 8080,
      username: u.username ? decodeURIComponent(u.username) : undefined,
      password: u.password ? decodeURIComponent(u.password) : undefined,
    };
  } catch {
    return null;
  }
}

export function setProxy(config: ProxyConfig | null): void {
  activeProxy = config;
  tunnelAgent?.destroy();
  tunnelAgent = null;
}

export function getProxy(): ProxyConfig | null {
  return activeProxy;
}

/** Reads the proxy configured in Windows "Internet Options" (what browsers use). */
export function detectSystemProxy(): ProxyConfig | null {
  const env = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (env) return parseProxyUrl(env);
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf-8', windowsHide: true, timeout: 4000 }
    );
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(out);
    const server = out.match(/ProxyServer\s+REG_SZ\s+(.+)/i)?.[1]?.trim();
    return enabled && server ? parseProxyUrl(server) : null;
  } catch {
    return null;
  }
}

function proxyAuthHeader(p: ProxyConfig): Record<string, string> {
  return p.username
    ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(`${p.username}:${p.password ?? ''}`).toString('base64') }
    : {};
}

function getTunnelAgent(proxy: ProxyConfig): https.Agent {
  if (tunnelAgent) return tunnelAgent;
  const agent = new https.Agent({ keepAlive: true, maxSockets: 128 });
  // https.Agent allows overriding createConnection with an async callback form.
  (agent as any).createConnection = (
    options: { host?: string; hostname?: string; port?: number | string; servername?: string },
    callback: (err: Error | null, socket?: import('node:net').Socket) => void
  ) => {
    const targetHost = options.hostname || options.host || '';
    const targetPort = options.port || 443;
    const req = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers: { Host: `${targetHost}:${targetPort}`, ...proxyAuthHeader(proxy) },
      timeout: 20000,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        callback(new Error(`El proxy rechazó la conexión (HTTP ${res.statusCode})`));
        return;
      }
      const secure = tls.connect({ socket, servername: options.servername || targetHost });
      secure.once('secureConnect', () => callback(null, secure as unknown as import('node:net').Socket));
      secure.once('error', (e) => callback(e));
    });
    req.on('error', (e) => callback(e));
    req.on('timeout', () => req.destroy(new Error('Tiempo de espera agotado con el proxy')));
    req.end();
  };
  tunnelAgent = agent;
  return agent;
}

export interface OpenInit {
  headers: Record<string, string>;
  timeout: number;
  signal?: AbortSignal;
  agent: http.Agent;
}

/** Opens a GET request honouring the configured proxy. */
export function openRequest(
  url: URL,
  init: OpenInit,
  onResponse: (res: http.IncomingMessage) => void
): http.ClientRequest {
  const proxy = activeProxy;
  const secure = url.protocol === 'https:';

  if (proxy && !secure) {
    // Plain HTTP through a proxy: send the absolute URL to the proxy itself
    return http.request(
      {
        host: proxy.host,
        port: proxy.port,
        method: 'GET',
        path: url.href,
        headers: { ...init.headers, Host: url.host, ...proxyAuthHeader(proxy) },
        timeout: init.timeout,
        signal: init.signal,
      },
      onResponse
    );
  }

  const transport = secure ? https : http;
  return transport.request(
    url,
    {
      method: 'GET',
      headers: init.headers,
      agent: proxy && secure ? getTunnelAgent(proxy) : init.agent,
      timeout: init.timeout,
      signal: init.signal,
    },
    onResponse
  );
}

// ---------------------------------------------------------------------------
// HTTP Digest authentication (RFC 7616: MD5 and SHA-256, qop=auth)
// ---------------------------------------------------------------------------

export function parseChallenge(header: string | string[] | undefined): { scheme: string; params: Record<string, string> } | null {
  const value = Array.isArray(header) ? header.find((h) => /^\s*digest/i.test(h)) ?? header[0] : header;
  if (!value) return null;
  const scheme = value.trim().split(/\s+/)[0].toLowerCase();
  const params: Record<string, string> = {};
  const re = /([a-z0-9_-]+)\s*=\s*(?:"([^"]*)"|([^\s,]*))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value.slice(scheme.length))) !== null) params[m[1].toLowerCase()] = m[2] ?? m[3];
  return { scheme, params };
}

export function buildDigestAuthorization(
  params: Record<string, string>,
  username: string,
  password: string,
  method: string,
  url: URL,
  nonceCount = 1
): string {
  const algo = (params.algorithm || 'MD5').toUpperCase();
  const hashName = algo.startsWith('SHA-256') ? 'sha256' : 'md5';
  const H = (s: string) => crypto.createHash(hashName).update(s).digest('hex');
  const uri = url.pathname + url.search;
  const qop = (params.qop || '').split(',').map((s) => s.trim()).find((q) => q === 'auth') ? 'auth' : '';
  const cnonce = crypto.randomBytes(8).toString('hex');
  const nc = nonceCount.toString(16).padStart(8, '0');

  let ha1 = H(`${username}:${params.realm}:${password}`);
  if (algo.endsWith('-SESS')) ha1 = H(`${ha1}:${params.nonce}:${cnonce}`);
  const ha2 = H(`${method}:${uri}`);
  const response = qop
    ? H(`${ha1}:${params.nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : H(`${ha1}:${params.nonce}:${ha2}`);

  const parts = [
    `username="${username}"`,
    `realm="${params.realm}"`,
    `nonce="${params.nonce}"`,
    `uri="${uri}"`,
    `response="${response}"`,
    `algorithm=${params.algorithm || 'MD5'}`,
  ];
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  if (params.opaque) parts.push(`opaque="${params.opaque}"`);
  return 'Digest ' + parts.join(', ');
}
