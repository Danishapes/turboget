import * as net from 'node:net';
import { sanitizeFilename } from '@turboget/shared';
import { HttpStatusError } from './http-client.ts';

export interface FtpOptions {
  auth?: { username: string; password: string };
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface FtpProbe {
  totalBytes: number;
  filename: string;
  acceptRanges: boolean;
}

interface Reply {
  code: number;
  text: string;
}

/** Minimal passive-mode FTP client: login, SIZE, REST (resume) and RETR. */
class FtpSession {
  private socket!: net.Socket;
  private buffer = '';
  private lines: string[] = [];
  private waiters: Array<(r: Reply) => void> = [];
  private failure: Error | null = null;
  private readonly timeoutMs: number;
  readonly host: string;
  readonly port: number;

  constructor(host: string, port: number, timeoutMs: number) {
    this.host = host;
    this.port = port;
    this.timeoutMs = timeoutMs;
  }

  async connect(signal?: AbortSignal): Promise<void> {
    this.socket = net.createConnection({ host: this.host, port: this.port });
    this.socket.setTimeout(this.timeoutMs);
    this.socket.setEncoding('utf-8');
    this.socket.on('data', (chunk: string) => this.onData(chunk));
    const fail = (err: Error) => {
      this.failure = this.failure ?? err;
      this.flushWaiters();
    };
    this.socket.on('error', fail);
    this.socket.on('timeout', () => {
      fail(new Error('El servidor FTP no responde (timeout)'));
      this.socket.destroy();
    });
    this.socket.on('close', () => fail(new Error('El servidor FTP cerró la conexión')));
    signal?.addEventListener('abort', () => this.destroy(), { once: true });

    await new Promise<void>((resolve, reject) => {
      this.socket.once('connect', () => resolve());
      this.socket.once('error', reject);
    });
    const hello = await this.read();
    if (hello.code !== 220) throw new Error(`FTP: bienvenida inesperada (${hello.code})`);
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    const parts = this.buffer.split(/\r?\n/);
    this.buffer = parts.pop() ?? '';
    for (const line of parts) if (line) this.lines.push(line);
    this.flushWaiters();
  }

  /** Replies end with a line "NNN text" (multi-line replies use "NNN-" before). */
  private takeReply(): Reply | null {
    const first = this.lines[0];
    if (!first) return null;
    const m = first.match(/^(\d{3})([ -])/);
    if (!m) {
      this.lines.shift();
      return this.takeReply();
    }
    if (m[2] === ' ') {
      this.lines.shift();
      return { code: parseInt(m[1], 10), text: first.slice(4) };
    }
    const endIdx = this.lines.findIndex((l, i) => i > 0 && l.startsWith(m[1] + ' '));
    if (endIdx < 0) return null;
    const block = this.lines.splice(0, endIdx + 1);
    return { code: parseInt(m[1], 10), text: block[block.length - 1].slice(4) };
  }

  private flushWaiters(): void {
    while (this.waiters.length) {
      const reply = this.takeReply();
      if (reply) {
        this.waiters.shift()!(reply);
      } else if (this.failure) {
        // Wake everyone with a synthetic error reply so awaiting code can throw.
        this.waiters.shift()!({ code: -1, text: this.failure.message });
      } else {
        break;
      }
    }
  }

  read(): Promise<Reply> {
    return new Promise((resolve, reject) => {
      this.waiters.push((r) => (r.code === -1 ? reject(new Error(r.text)) : resolve(r)));
      this.flushWaiters();
    });
  }

  async cmd(line: string): Promise<Reply> {
    if (this.failure) throw this.failure;
    this.socket.write(line + '\r\n');
    return this.read();
  }

  async login(user: string, pass: string): Promise<void> {
    let r = await this.cmd(`USER ${user}`);
    if (r.code === 331) r = await this.cmd(`PASS ${pass}`);
    if (r.code !== 230) {
      throw new HttpStatusError(401, 'Usuario o contraseña FTP incorrectos');
    }
    await this.cmd('TYPE I');
  }

  /** Opens a passive data connection. */
  async openData(): Promise<net.Socket> {
    const r = await this.cmd('PASV');
    const m = r.text.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/);
    if (r.code !== 227 || !m) throw new Error('El servidor FTP no admite modo pasivo');
    const port = parseInt(m[5], 10) * 256 + parseInt(m[6], 10);
    // Servers behind NAT often announce a private address: always reuse the control host.
    const data = net.createConnection({ host: this.host, port });
    data.setTimeout(this.timeoutMs);
    data.on('timeout', () => data.destroy(new Error('La transferencia FTP se quedó sin datos (timeout)')));
    await new Promise<void>((resolve, reject) => {
      data.once('connect', () => resolve());
      data.once('error', reject);
    });
    return data;
  }

  destroy(): void {
    try {
      this.socket?.destroy();
    } catch {
      /* already closed */
    }
  }

  quit(): void {
    try {
      this.socket.write('QUIT\r\n');
    } catch {
      /* ignore */
    }
    setTimeout(() => this.destroy(), 200).unref?.();
  }
}

function describe(url: string, options: FtpOptions) {
  const u = new URL(url);
  const user = options.auth?.username || decodeURIComponent(u.username) || 'anonymous';
  const pass = options.auth?.username
    ? options.auth.password
    : decodeURIComponent(u.password) || 'anonymous@turboget.app';
  const remotePath = decodeURIComponent(u.pathname);
  return {
    host: u.hostname,
    port: u.port ? parseInt(u.port, 10) : 21,
    user,
    pass,
    remotePath,
    filename: sanitizeFilename(remotePath.split('/').pop() || 'download.bin'),
  };
}

async function openSession(url: string, options: FtpOptions) {
  const info = describe(url, options);
  const session = new FtpSession(info.host, info.port, options.timeoutMs ?? 20000);
  await session.connect(options.signal);
  try {
    await session.login(info.user, info.pass);
  } catch (e) {
    session.destroy();
    throw e;
  }
  return { session, info };
}

export async function ftpProbe(url: string, options: FtpOptions = {}): Promise<FtpProbe> {
  const { session, info } = await openSession(url, options);
  try {
    const size = await session.cmd(`SIZE ${info.remotePath}`);
    if (size.code === 550) {
      throw new HttpStatusError(404, 'El archivo no existe en el servidor FTP');
    }
    const totalBytes = size.code === 213 ? parseInt(size.text.trim(), 10) || 0 : 0;
    // Resume support: REST must be accepted with 350
    const rest = await session.cmd('REST 1');
    return { totalBytes, filename: info.filename, acceptRanges: totalBytes > 0 && rest.code === 350 };
  } finally {
    session.quit();
  }
}

/** Starts RETR from `offset`. Closing/ending the stream also closes the control connection. */
export async function ftpOpenStream(
  url: string,
  offset: number,
  options: FtpOptions = {}
): Promise<{ stream: NodeJS.ReadableStream }> {
  const { session, info } = await openSession(url, options);
  try {
    const data = await session.openData();
    if (offset > 0) {
      const rest = await session.cmd(`REST ${offset}`);
      if (rest.code !== 350) throw new Error('El servidor FTP no permite reanudar');
    }
    const retr = await session.cmd(`RETR ${info.remotePath}`);
    if (retr.code === 550) throw new HttpStatusError(404, 'El archivo no existe en el servidor FTP');
    if (retr.code !== 150 && retr.code !== 125) {
      throw new Error(`FTP: RETR rechazado (${retr.code} ${retr.text})`);
    }
    data.once('close', () => session.quit());
    options.signal?.addEventListener('abort', () => data.destroy(), { once: true });
    return { stream: data };
  } catch (e) {
    session.destroy();
    throw e;
  }
}
