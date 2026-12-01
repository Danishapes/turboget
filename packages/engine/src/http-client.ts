import * as http from 'node:http';
import * as https from 'node:https';
import { URL } from 'node:url';
import { sanitizeFilename } from '@turboget/shared';
import { openRequest, parseChallenge, buildDigestAuthorization } from './net-support.ts';

export interface HttpProbeResult {
  url: string;
  finalUrl: string;
  totalBytes: number;
  acceptRanges: boolean;
  etag?: string;
  lastModified?: string;
  filename: string;
  mimeType?: string;
  isStream?: boolean;
  isHtml?: boolean;
}

export interface HttpRequestOptions {
  headers?: Record<string, string>;
  auth?: {
    username: string;
    password: string;
    type?: 'basic' | 'digest' | 'ntlm';
  };
  timeoutMs?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
  /** Internal: Authorization header negotiated after a 401 challenge. */
  authorization?: string;
}

/** Error carrying the HTTP status so callers can decide if a retry makes sense. */
export class HttpStatusError extends Error {
  public readonly statusCode: number;
  /** True when retrying the same request cannot possibly succeed (404, 403, 410...). */
  public readonly fatal: boolean;

  constructor(statusCode: number, message?: string) {
    super(message ?? `HTTP ${statusCode}`);
    this.name = 'HttpStatusError';
    this.statusCode = statusCode;
    this.fatal =
      statusCode >= 400 && statusCode < 500 && statusCode !== 408 && statusCode !== 429;
  }
}

const MIME_EXTENSIONS: Record<string, string> = {
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/pdf': '.pdf',
  'application/x-rar-compressed': '.rar',
  'application/vnd.rar': '.rar',
  'application/x-7z-compressed': '.7z',
  'application/gzip': '.gz',
  'application/x-msdownload': '.exe',
  'application/vnd.microsoft.portable-executable': '.exe',
  'application/x-msi': '.msi',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/flac': '.flac',
  'audio/ogg': '.ogg',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

/**
 * High-performance HTTP/HTTPS client tailored for segmented range downloads.
 */
export class HttpClient {
  private static readonly DEFAULT_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  // Keep-alive agents let every segment of a download reuse TLS sessions.
  private static readonly httpAgent = new http.Agent({ keepAlive: true, maxSockets: 128 });
  private static readonly httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 128 });

  /**
   * Extracts filename from Content-Disposition header, falling back to URL pathname.
   */
  static extractFilename(contentDisposition: string | undefined, urlStr: string): string {
    if (contentDisposition) {
      // RFC 5987 filename*=UTF-8''filename.ext
      const utf8Match = contentDisposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
      if (utf8Match && utf8Match[1]) {
        try {
          return sanitizeFilename(decodeURIComponent(utf8Match[1].trim()));
        } catch {}
      }

      const quoted = contentDisposition.match(/filename\s*=\s*"([^"]+)"/i);
      if (quoted && quoted[1]) {
        return sanitizeFilename(quoted[1].trim());
      }
      const bare = contentDisposition.match(/filename\s*=\s*([^;]+)/i);
      if (bare && bare[1]) {
        return sanitizeFilename(bare[1].trim().replace(/^['"]|['"]$/g, ''));
      }
    }

    try {
      const parsed = new URL(urlStr);
      const pathname = parsed.pathname;
      const base = pathname.substring(pathname.lastIndexOf('/') + 1);
      if (base && base.length > 0) {
        let decoded = base;
        try {
          decoded = decodeURIComponent(base);
        } catch {}
        return sanitizeFilename(decoded);
      }
    } catch {}

    return 'download.bin';
  }

  /** Adds an extension inferred from the MIME type when the name has none. */
  static ensureExtension(filename: string, mimeType?: string): string {
    if (/\.[A-Za-z0-9]{1,6}$/.test(filename) || !mimeType) return filename;
    const ext = MIME_EXTENSIONS[mimeType.split(';')[0].trim().toLowerCase()];
    return ext ? filename + ext : filename;
  }

  private static buildHeaders(
    currentUrl: string,
    originUrl: string,
    options: HttpRequestOptions,
    extra: Record<string, string>
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': this.DEFAULT_USER_AGENT,
      Accept: '*/*',
      'Accept-Encoding': 'identity',
      ...extra,
    };

    // Never leak credentials/cookies to a different host after a redirect.
    const sameHost = new URL(currentUrl).host === new URL(originUrl).host;
    for (const [key, value] of Object.entries(options.headers ?? {})) {
      const lower = key.toLowerCase();
      if (!sameHost && (lower === 'cookie' || lower === 'authorization')) continue;
      if (lower === 'range' || lower === 'accept-encoding') continue;
      // Replace defaults case-insensitively (e.g. user-agent vs User-Agent)
      for (const existing of Object.keys(headers)) {
        if (existing.toLowerCase() === lower) delete headers[existing];
      }
      headers[key] = value;
    }

    if (sameHost) {
      const target = new URL(currentUrl);
      if (options.authorization) {
        headers['Authorization'] = options.authorization;
      } else if (options.auth?.username) {
        const cached = this.digestCache.get(target.host);
        if (cached) {
          headers['Authorization'] = buildDigestAuthorization(
            cached.params, options.auth.username, options.auth.password ?? '', 'GET', target, ++cached.nc
          );
        } else if (options.auth.type !== 'digest') {
          const credentials = Buffer.from(`${options.auth.username}:${options.auth.password ?? ''}`).toString('base64');
          headers['Authorization'] = `Basic ${credentials}`;
        }
      }
    }
    return headers;
  }

  private static readonly digestCache = new Map<string, { params: Record<string, string>; nc: number }>();

  /** Answers a 401 challenge (Digest or Basic) using the supplied credentials. */
  private static answerChallenge(
    resHeaders: http.IncomingHttpHeaders,
    url: URL,
    options: HttpRequestOptions
  ): string | null {
    const user = options.auth?.username;
    if (!user) return null;
    const challenge = parseChallenge(resHeaders['www-authenticate']);
    if (!challenge) return null;
    const pass = options.auth?.password ?? '';
    if (challenge.scheme === 'digest') {
      this.digestCache.set(url.host, { params: challenge.params, nc: 1 });
      return buildDigestAuthorization(challenge.params, user, pass, 'GET', url, 1);
    }
    if (challenge.scheme === 'basic') {
      return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
    }
    return null;
  }

  private static agentFor(url: URL): http.Agent {
    return url.protocol === 'https:' ? this.httpsAgent : this.httpAgent;
  }

  /**
   * Probes the URL (Range: bytes=0-0) to discover size, range support and file name.
   * Falls back to a plain GET if the server rejects the ranged probe.
   */
  static async probe(urlStr: string, options: HttpRequestOptions = {}): Promise<HttpProbeResult> {
    try {
      return await this.probeOnce(urlStr, options, true);
    } catch (err) {
      if (err instanceof HttpStatusError && err.statusCode !== 404 && err.statusCode !== 410 && err.statusCode !== 401) {
        return this.probeOnce(urlStr, options, false);
      }
      throw err;
    }
  }

  private static async probeOnce(
    urlStr: string,
    options: HttpRequestOptions,
    withRange: boolean
  ): Promise<HttpProbeResult> {
    const maxRedirects = options.maxRedirects ?? 10;
    let currentUrl = urlStr;
    let redirectCount = 0;
    let authRetries = 0;
    let authorization = options.authorization;

    while (redirectCount <= maxRedirects) {
      const parsedUrl = new URL(currentUrl);
      const headers = this.buildHeaders(
        currentUrl,
        urlStr,
        { ...options, authorization },
        withRange ? { Range: 'bytes=0-0' } : {}
      );

      const res = await new Promise<{
        statusCode: number;
        headers: http.IncomingHttpHeaders;
        firstBytes: Buffer;
      }>((resolve, reject) => {
        const req = openRequest(
          parsedUrl,
          {
            headers,
            agent: this.agentFor(parsedUrl),
            timeout: options.timeoutMs ?? 20000,
            signal: options.signal,
          },
          (response) => {
            const chunks: Buffer[] = [];
            let bytesRead = 0;
            let done = false;

            const finish = () => {
              if (done) return;
              done = true;
              // Stop reading: for a full-GET fallback we must not pull the whole file.
              response.destroy();
              resolve({
                statusCode: response.statusCode ?? 0,
                headers: response.headers,
                firstBytes: Buffer.concat(chunks),
              });
            };

            response.on('data', (chunk: Buffer) => {
              chunks.push(chunk);
              bytesRead += chunk.length;
              if (bytesRead >= 2048) finish();
            });
            response.on('end', finish);
            response.on('error', finish);
            response.on('close', finish);
          }
        );

        req.on('error', (err) => reject(err));
        req.on('timeout', () => req.destroy(new Error('Probe request timed out')));
        req.end();
      });

      if (res.statusCode === 401 && authRetries < 2) {
        const answer = this.answerChallenge(res.headers, parsedUrl, options);
        if (answer) {
          authorization = answer;
          authRetries++;
          continue;
        }
      }

      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        currentUrl = new URL(res.headers.location, currentUrl).href;
        redirectCount++;
        continue;
      }

      // 416 on a zero-length file with Range: treat as an empty, non-ranged resource
      if (res.statusCode === 416) {
        const m = String(res.headers['content-range'] ?? '').match(/\*\/(\d+)/);
        const total = m ? parseInt(m[1], 10) : 0;
        return {
          url: urlStr,
          finalUrl: currentUrl,
          totalBytes: total,
          acceptRanges: false,
          filename: this.ensureExtension(
            this.extractFilename(res.headers['content-disposition'] as string | undefined, currentUrl),
            res.headers['content-type'] as string | undefined
          ),
          mimeType: res.headers['content-type'] as string | undefined,
        };
      }

      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new HttpStatusError(res.statusCode, `El servidor respondió HTTP ${res.statusCode}`);
      }

      const contentRangeHeader = res.headers['content-range'];
      const acceptRangesHeader = String(res.headers['accept-ranges'] ?? '').toLowerCase();
      const rangeConfirmed = res.statusCode === 206 || Boolean(contentRangeHeader);

      let totalBytes = 0;
      if (contentRangeHeader) {
        const match = String(contentRangeHeader).match(/\/(\d+)/);
        if (match && match[1]) totalBytes = parseInt(match[1], 10);
      } else if (res.statusCode === 200 && res.headers['content-length']) {
        totalBytes = parseInt(res.headers['content-length'] as string, 10) || 0;
      }

      // A server answering 200 to a ranged request ignores ranges even if it
      // advertises "Accept-Ranges: bytes", so only trust an actual 206 when we asked.
      const acceptRanges =
        totalBytes > 0 && (rangeConfirmed || (!withRange && acceptRangesHeader === 'bytes'));

      const contentType = ((res.headers['content-type'] as string) || '').toLowerCase();
      const firstBytesText = res.firstBytes.toString('utf-8').trim();
      const isMimeStream =
        contentType.includes('mpegurl') ||
        contentType.includes('dash+xml') ||
        contentType.includes('vnd.ms-sstr+xml');
      const isPlaylistContent =
        firstBytesText.startsWith('#EXTM3U') ||
        firstBytesText.includes('#EXT-X-TARGETDURATION') ||
        firstBytesText.startsWith('<MPD');

      const filename = this.ensureExtension(
        this.extractFilename(res.headers['content-disposition'] as string | undefined, currentUrl),
        contentType
      );

      return {
        url: urlStr,
        finalUrl: currentUrl,
        totalBytes,
        acceptRanges,
        etag: res.headers.etag as string | undefined,
        lastModified: res.headers['last-modified'] as string | undefined,
        filename,
        mimeType: res.headers['content-type'] as string | undefined,
        isStream: isMimeStream || isPlaylistContent,
        isHtml: contentType.startsWith('text/html'),
      };
    }

    throw new Error('Demasiadas redirecciones HTTP');
  }

  /**
   * Opens a byte-range stream, following redirects. When a range was requested
   * the server MUST answer 206 (or 200 when the whole file was requested);
   * anything else would corrupt the file, so it is rejected.
   */
  static async requestRangeStream(
    urlStr: string,
    startByte: number,
    endByte?: number,
    options: HttpRequestOptions = {}
  ): Promise<{ stream: NodeJS.ReadableStream; statusCode: number; headers: http.IncomingHttpHeaders }> {
    const maxRedirects = options.maxRedirects ?? 8;
    let currentUrl = urlStr;
    let redirectCount = 0;
    let authRetries = 0;
    let authorization = options.authorization;

    while (redirectCount <= maxRedirects) {
      const parsedUrl = new URL(currentUrl);

      const extra: Record<string, string> = {};
      const ranged = startByte > 0 || endByte !== undefined;
      if (endByte !== undefined && endByte >= startByte) {
        extra['Range'] = `bytes=${startByte}-${endByte}`;
      } else if (startByte > 0) {
        extra['Range'] = `bytes=${startByte}-`;
      }
      const headers = this.buildHeaders(currentUrl, urlStr, { ...options, authorization }, extra);

      const res = await new Promise<{
        stream: NodeJS.ReadableStream;
        statusCode: number;
        headers: http.IncomingHttpHeaders;
      }>((resolve, reject) => {
        const req = openRequest(
          parsedUrl,
          {
            headers,
            agent: this.agentFor(parsedUrl),
            timeout: options.timeoutMs ?? 25000,
            signal: options.signal,
          },
          (response) => {
            const code = response.statusCode ?? 0;
            if ((code >= 300 && code < 400 && response.headers.location) || (code === 401 && options.auth?.username)) {
              response.resume();
              resolve({ stream: response, statusCode: code, headers: response.headers });
            } else if (code === 206 || (code === 200 && (!ranged || startByte === 0))) {
              resolve({ stream: response, statusCode: code, headers: response.headers });
            } else if (code === 200) {
              response.destroy();
              reject(new Error('El servidor ignoró la petición de rango (HTTP 200)'));
            } else {
              response.resume();
              reject(new HttpStatusError(code, `El servidor respondió HTTP ${code}`));
            }
          }
        );

        req.on('error', (err) => reject(err));
        req.on('timeout', () => req.destroy(new Error('La conexión se quedó sin datos (timeout)')));
        req.end();
      });

      if (res.statusCode === 401) {
        const answer = authRetries < 2 ? this.answerChallenge(res.headers, parsedUrl, options) : null;
        if (!answer) throw new HttpStatusError(401, 'Usuario o contraseña incorrectos (HTTP 401)');
        authorization = answer;
        authRetries++;
        continue;
      }

      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        currentUrl = new URL(res.headers.location, currentUrl).href;
        redirectCount++;
        continue;
      }

      return res;
    }

    throw new Error('Demasiadas redirecciones HTTP');
  }
}
