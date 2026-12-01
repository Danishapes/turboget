import { test, describe } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { DownloadTask } from '../src/download-task.ts';
import { DownloadEngine } from '../src/engine.ts';

const DATA = crypto.randomBytes(4 * 1024 * 1024);
const HASH = crypto.createHash('sha256').update(DATA).digest('hex');

/** Server that cuts every ranged connection short (clean FIN) the first N times. */
function startFlakyServer(cutsAllowed: number, slowMs = 0): Promise<{ url: string; close: () => void }> {
  let cuts = 0;
  const server = http.createServer((req, res) => {
    const m = String(req.headers.range ?? '').match(/bytes=(\d+)-(\d*)/);
    const start = m ? parseInt(m[1], 10) : 0;
    const end = m && m[2] ? Math.min(parseInt(m[2], 10), DATA.length - 1) : DATA.length - 1;
    const body = DATA.subarray(start, end + 1);
    const ranged = Boolean(m);
    res.writeHead(ranged ? 206 : 200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': body.length,
      ...(ranged ? { 'Content-Range': `bytes ${start}-${end}/${DATA.length}` } : {}),
    });
    const isProbe = req.headers.range === 'bytes=0-0';
    if (!isProbe && cuts < cutsAllowed && body.length > 100_000) {
      cuts++;
      res.write(body.subarray(0, 50_000));
      setTimeout(() => res.socket?.end(), 5); // premature, "clean" close
      return;
    }
    if (slowMs > 0 && !isProbe) {
      let off = 0;
      const t = setInterval(() => {
        if (off >= body.length) { clearInterval(t); res.end(); return; }
        res.write(body.subarray(off, off + 65536));
        off += 65536;
      }, slowMs);
      res.on('close', () => clearInterval(t));
      return;
    }
    res.end(body);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as { port: number }).port}/file.bin`,
        close: () => { server.closeAllConnections(); server.close(); },
      })
    )
  );
}

describe('Robustness', () => {
  test('survives connections closed early without an error (no corrupt file)', async () => {
    const srv = await startFlakyServer(6);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-rob-'));
    try {
      const task = new DownloadTask({
        id: 'flaky', url: srv.url, saveDirectory: tmp, tempDirectory: tmp,
        filename: 'out.bin', connectionsLimit: 4, hashExpected: HASH, hashAlgorithm: 'sha256',
      });
      await task.start();
      assert.strictEqual(task.status, 'completed', task.errorMessage);
      assert.strictEqual(fs.statSync(path.join(tmp, 'out.bin')).size, DATA.length);
    } finally { srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  test('downloads survive an app restart (engine store) and resume', async () => {
    const srv = await startFlakyServer(0, 60);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-rob-'));
    const opts = { defaultSaveDirectory: tmp, tempDirectory: path.join(tmp, 't'), storePath: path.join(tmp, 'd.json') };
    try {
      const e1 = new DownloadEngine(opts);
      e1.addDownload({ id: 'a', url: srv.url, filename: 'r.bin', connectionsLimit: 4 });
      await new Promise((r) => setTimeout(r, 400));
      assert.strictEqual(e1.getTask('a')!.status, 'downloading');
      await e1.destroy(); // simulates quitting the app

      const e2 = new DownloadEngine(opts);
      const restored = e2.getTask('a');
      assert.ok(restored, 'task should be restored');
      assert.strictEqual(restored!.status, 'paused');
      assert.ok(restored!.downloadedBytes > 0, 'progress should be kept');
      await e2.resumeDownload('a');
      assert.strictEqual(e2.getTask('a')!.status, 'completed', e2.getTask('a')!.errorMessage);
      const out = fs.readFileSync(path.join(tmp, 'r.bin'));
      assert.strictEqual(crypto.createHash('sha256').update(out).digest('hex'), HASH);
      await e2.destroy();
    } finally { srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  test('HTTP 404 fails fast instead of retrying forever', async () => {
    const server = http.createServer((_q, r) => { r.writeHead(404); r.end(); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-rob-'));
    try {
      const task = new DownloadTask({
        id: 'nf', url: `http://127.0.0.1:${(server.address() as { port: number }).port}/x.bin`,
        saveDirectory: tmp, tempDirectory: tmp,
      });
      task.on('error', () => {});
      const t0 = Date.now();
      await task.start();
      assert.strictEqual(task.status, 'error');
      assert.ok(Date.now() - t0 < 3000);
    } finally { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});
