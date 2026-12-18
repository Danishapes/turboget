import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as http from 'node:http';
import * as crypto from 'node:crypto';
import { DownloadTask } from '../src/download-task.ts';
import { FileHasher } from '../src/hasher.ts';

const MB = 1024 * 1024;

/**
 * /primary serves the file slowly and, after `failAfter` bytes, drops every connection and answers
 * 404 from then on (the link died mid-download). /mirror always works. /auth needs a login.
 */
class MirrorServer {
  server: http.Server | null = null;
  port = 0;
  data = crypto.randomBytes(3 * MB);
  hash = crypto.createHash('sha256').update(this.data).digest('hex');
  failAfter = MB;
  primaryServed = 0;
  mirrorServed = 0;
  primaryDead = false;
  authSeen: string[] = [];
  private open = new Set<http.ServerResponse>();

  start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = http.createServer((req, res) => this.handle(req, res));
      this.server.listen(0, '127.0.0.1', () => {
        this.port = (this.server!.address() as { port: number }).port;
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    this.server?.closeAllConnections();
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  url(p: string): string {
    return `http://127.0.0.1:${this.port}${p}`;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname === '/auth') {
      this.authSeen.push(String(req.headers.authorization ?? ''));
      const ok = req.headers.authorization === 'Basic ' + Buffer.from('ana:secreto').toString('base64');
      if (!ok) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' });
        res.end();
        return;
      }
    }
    const primary = pathname === '/primary';
    if (primary && this.primaryDead) {
      res.writeHead(404);
      res.end();
      return;
    }
    const m = String(req.headers.range ?? '').match(/bytes=(\d+)-(\d*)/);
    const start = m ? parseInt(m[1], 10) : 0;
    const end = m && m[2] ? Math.min(parseInt(m[2], 10), this.data.length - 1) : this.data.length - 1;
    res.writeHead(m ? 206 : 200, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      ...(m ? { 'Content-Range': `bytes ${start}-${end}/${this.data.length}` } : {}),
      'Content-Length': String(end - start + 1),
    });
    this.open.add(res);
    let closed = false;
    res.on('close', () => {
      closed = true;
      this.open.delete(res);
    });
    let pos = start;
    const step = () => {
      if (closed) return;
      if (primary && this.primaryServed >= this.failAfter) {
        // The link dies: cut everything that is still open.
        this.primaryDead = true;
        for (const r of this.open) r.destroy();
        return;
      }
      const next = Math.min(pos + 32 * 1024, end + 1);
      res.write(this.data.subarray(pos, next));
      if (primary) this.primaryServed += next - pos;
      else if (pathname === '/mirror' && !(start === 0 && end === 0)) this.mirrorServed += next - pos;
      pos = next;
      if (pos > end) res.end();
      else setTimeout(step, primary ? 10 : 2);
    };
    step();
  }
}

describe('Espejos, duplicados e inicios de sesión (1.3.0)', () => {
  let server: MirrorServer;
  let tempDir: string;
  let saveDir: string;

  before(async () => {
    server = new MirrorServer();
    await server.start();
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tg-mirror-temp-'));
    saveDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tg-mirror-save-'));
  });

  after(async () => {
    await server.stop();
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(saveDir, { recursive: true, force: true }).catch(() => {});
  });

  test('si el enlace muere a mitad (404), sigue desde un espejo sin perder lo descargado', async () => {
    const task = new DownloadTask({
      id: 'mirror-mid',
      url: server.url('/primary'),
      mirrors: [server.url('/mirror')],
      saveDirectory: saveDir,
      filename: 'mirror.dat',
      tempDirectory: tempDir,
      connectionsLimit: 4,
    });
    const switched: Array<{ from: string; to: string }> = [];
    task.on('mirror_switched', (e) => switched.push(e));
    await task.start();
    assert.strictEqual(task.status, 'completed', task.errorMessage);
    assert.strictEqual(switched.length, 1, 'should switch to the mirror once');
    assert.strictEqual(switched[0].to, server.url('/mirror'));
    assert.ok(server.primaryDead, 'the primary link should have died during the test');
    assert.ok(
      server.mirrorServed < server.data.length,
      `the mirror should only send what was missing (${server.mirrorServed} of ${server.data.length})`
    );
    assert.strictEqual(await FileHasher.compute(task.savePath, 'sha256'), server.hash);
  });

  test('sin espejos, el 404 a mitad sigue siendo un error', async () => {
    const task = new DownloadTask({
      id: 'no-mirror',
      url: server.url('/primary'), // already dead: 404 from the start
      saveDirectory: saveDir,
      filename: 'dead.dat',
      tempDirectory: tempDir,
      connectionsLimit: 2,
    });
    task.on('error', () => {}); // the engine always listens; without a listener emit('error') throws
    await task.start();
    assert.strictEqual(task.status, 'error');
    assert.match(task.errorMessage ?? '', /404/);
  });

  test('archivo existente: por defecto se guarda como "nombre (1)", con overwrite se reemplaza', async () => {
    const existing = path.join(saveDir, 'dup.dat');
    await fs.promises.writeFile(existing, 'viejo');

    const keep = new DownloadTask({
      id: 'dup-rename', url: server.url('/mirror'), saveDirectory: saveDir, filename: 'dup.dat', tempDirectory: tempDir, connectionsLimit: 2,
    });
    await keep.start();
    assert.strictEqual(keep.status, 'completed', keep.errorMessage);
    assert.strictEqual(path.basename(keep.savePath), 'dup (1).dat');
    assert.strictEqual(await fs.promises.readFile(existing, 'utf-8'), 'viejo');

    const replace = new DownloadTask({
      id: 'dup-overwrite', url: server.url('/mirror'), saveDirectory: saveDir, filename: 'dup.dat', tempDirectory: tempDir, connectionsLimit: 2,
      onDuplicate: 'overwrite',
    });
    await replace.start();
    assert.strictEqual(replace.status, 'completed', replace.errorMessage);
    assert.strictEqual(replace.savePath, existing);
    assert.strictEqual(await FileHasher.compute(existing, 'sha256'), server.hash);
  });

  test('usa el inicio de sesión guardado del sitio cuando la descarga no trae uno', async () => {
    const asked: string[] = [];
    const task = new DownloadTask({
      id: 'site-login', url: server.url('/auth'), saveDirectory: saveDir, filename: 'auth.dat', tempDirectory: tempDir, connectionsLimit: 2,
      authProvider: (url) => {
        asked.push(url);
        return { username: 'ana', password: 'secreto' };
      },
    });
    await task.start();
    assert.strictEqual(task.status, 'completed', task.errorMessage);
    assert.ok(asked.length > 0 && asked.every((u) => u === server.url('/auth')));
    assert.strictEqual(await FileHasher.compute(task.savePath, 'sha256'), server.hash);
    // Never written with the download (it is asked again on every connection).
    assert.ok(!JSON.stringify(task.toJSON()).includes('secreto'));
  });
});
