import { test, describe } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { DownloadTask } from '../src/download-task.ts';
import { DownloadEngine } from '../src/engine.ts';
import { DiskWriter } from '../src/disk-writer.ts';

const DATA = crypto.randomBytes(4 * 1024 * 1024);
const HASH = crypto.createHash('sha256').update(DATA).digest('hex');

/** Ranged server that trickles 64 KB every `slowMs`, so a download stays running for a while. */
function startSlowServer(slowMs: number): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    const m = String(req.headers.range ?? '').match(/bytes=(\d+)-(\d*)/);
    const start = m ? parseInt(m[1], 10) : 0;
    const end = m && m[2] ? Math.min(parseInt(m[2], 10), DATA.length - 1) : DATA.length - 1;
    const body = DATA.subarray(start, end + 1);
    res.writeHead(m ? 206 : 200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': body.length,
      ...(m ? { 'Content-Range': `bytes ${start}-${end}/${DATA.length}` } : {}),
    });
    if (req.headers.range === 'bytes=0-0') { res.end(body); return; }
    let off = 0;
    const t = setInterval(() => {
      if (off >= body.length) { clearInterval(t); res.end(); return; }
      res.write(body.subarray(off, off + 65536));
      off += 65536;
    }, slowMs);
    res.on('close', () => clearInterval(t));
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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Pause and delete always respond', () => {
  test('pause is reported at once and returns even when a disk write is stuck', async () => {
    const srv = await startSlowServer(40);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-stop-'));
    const original = DiskWriter.prototype.writeChunk;
    let stuck = false;
    DiskWriter.prototype.writeChunk = function (this: DiskWriter, buf: Buffer, off: number) {
      return stuck ? new Promise<number>(() => {}) : original.call(this, buf, off);
    };
    try {
      const task = new DownloadTask({ id: 's1', url: srv.url, saveDirectory: tmp, tempDirectory: tmp, filename: 'a.bin', connectionsLimit: 4 });
      void task.start();
      await wait(400);
      assert.strictEqual(task.status, 'downloading');
      stuck = true; // like a write blocked by the disk (huge file, slow drive...)
      await wait(150);

      let reported = false;
      task.on('status_changed', (s) => { if (s === 'paused') reported = true; });
      const t0 = Date.now();
      const p = task.pause();
      assert.strictEqual(reported, true, 'the UI must hear "paused" before connections finish closing');
      await p;
      assert.ok(Date.now() - t0 < 7000, 'pause() must not wait forever');
      assert.strictEqual(task.status, 'paused');
    } finally {
      DiskWriter.prototype.writeChunk = original;
      srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('a deleted download leaves the list at once and does not come back', async () => {
    const srv = await startSlowServer(40);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-stop-'));
    try {
      const eng = new DownloadEngine({ defaultSaveDirectory: tmp, tempDirectory: path.join(tmp, 't') });
      eng.addDownload({ id: 'd1', url: srv.url, filename: 'b.bin', connectionsLimit: 4 });
      await wait(400);
      const statuses: string[] = [];
      eng.on('task_status_changed', (d: { id: string; status: string }) => { if (d.id === 'd1') statuses.push(d.status); });
      const p = eng.cancelDownload('d1');
      assert.strictEqual(eng.getTask('d1'), undefined, 'gone before connections close');
      await p;
      assert.ok(!eng.getAllTasks().some((d) => d.id === 'd1'));
      assert.deepStrictEqual(statuses, [], 'no late status event that would re-add it to the list');
      await eng.destroy();
    } finally {
      srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('resume right after pause waits for old connections and gives an intact file', async () => {
    const srv = await startSlowServer(10);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-stop-'));
    try {
      const task = new DownloadTask({
        id: 's3', url: srv.url, saveDirectory: tmp, tempDirectory: tmp, filename: 'c.bin',
        connectionsLimit: 4, hashExpected: HASH, hashAlgorithm: 'sha256',
      });
      void task.start();
      await wait(250);
      void task.pause();
      await task.start(); // pressed "Resume" immediately
      assert.strictEqual(task.status, 'completed', task.errorMessage);
      assert.strictEqual(fs.statSync(path.join(tmp, 'c.bin')).size, DATA.length);
    } finally {
      srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
