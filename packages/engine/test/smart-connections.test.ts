import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as http from 'node:http';
import * as crypto from 'node:crypto';
import { DynamicSegmenter } from '../src/segmenter.ts';
import type { InternalSegment } from '../src/segmenter.ts';
import { ConnectionWatchdog } from '../src/connection-watchdog.ts';
import { HostConnectionLimiter } from '../src/host-limiter.ts';
import { DownloadTask } from '../src/download-task.ts';
import { FileHasher } from '../src/hasher.ts';

const MB = 1024 * 1024;

/** Ranged file server that sends slowly, counts open connections and can misbehave per path. */
class PacedServer {
  server: http.Server | null = null;
  port = 0;
  data = crypto.randomBytes(4 * MB);
  hash = crypto.createHash('sha256').update(this.data).digest('hex');
  active = 0;
  maxActive = 0;
  stalled = false;
  refused = 0;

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

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const m = String(req.headers.range ?? '').match(/bytes=(\d+)-(\d*)/);
    const start = m ? parseInt(m[1], 10) : 0;
    const end = m && m[2] ? Math.min(parseInt(m[2], 10), this.data.length - 1) : this.data.length - 1;
    const probe = start === 0 && end === 0;
    const pathname = (req.url ?? '').split('?')[0];

    if (!probe && pathname === '/limit2' && this.active >= 2) {
      this.refused++;
      res.writeHead(429, { 'Retry-After': '1' });
      res.end();
      return;
    }

    res.writeHead(206, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${this.data.length}`,
      'Content-Length': String(end - start + 1),
    });
    if (probe) {
      res.end(this.data.subarray(0, 1));
      return;
    }

    this.active++;
    this.maxActive = Math.max(this.maxActive, this.active);
    let closed = false;
    res.on('close', () => {
      closed = true;
      this.active--;
    });

    // The first connection for the second half sends a little and then hangs forever.
    const stallThis = pathname === '/stall-once' && !this.stalled && start >= this.data.length / 2;
    if (stallThis) this.stalled = true;

    let pos = start;
    const step = () => {
      if (closed) return;
      if (stallThis && pos - start >= 64 * 1024) return; // stuck: no more data, no end
      const next = Math.min(pos + 64 * 1024, end + 1);
      res.write(this.data.subarray(pos, next));
      pos = next;
      if (pos > end) res.end();
      else setTimeout(step, 15);
    };
    step();
  }
}

function seg(partial: Partial<InternalSegment>): InternalSegment {
  return { index: 0, start: 0, end: 0, current: 0, status: 'downloading', speedBps: 0, bytesDownloadedInWindow: 0, ...partial };
}

describe('Smarter connections (1.2.0)', () => {
  let server: PacedServer;
  let tempDir: string;
  let saveDir: string;

  before(async () => {
    server = new PacedServer();
    await server.start();
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tg-smart-temp-'));
    saveDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tg-smart-save-'));
  });

  after(async () => {
    await server.stop();
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(saveDir, { recursive: true, force: true }).catch(() => {});
  });

  test('a free connection helps the segment that will finish last, and takes most of a slow one', () => {
    const s = new DynamicSegmenter(20 * MB, 2, 512 * 1024);
    // Big but fast: 8 MB left at 4 MB/s = 2 s. Smaller but slow: 4 MB left at 0.25 MB/s = 16 s.
    s.segments = [
      seg({ index: 0, start: 0, end: 10 * MB - 1, current: 2 * MB, speedBps: 4 * MB }),
      seg({ index: 1, start: 10 * MB, end: 20 * MB - 1, current: 16 * MB, speedBps: MB / 4 }),
    ];
    const created = s.trySplitSlowestSegment();
    assert.ok(created, 'a segment should have been split');
    const slow = s.segments[1];
    assert.strictEqual(created.end, 20 * MB - 1);
    assert.strictEqual(created.start, slow.end + 1);
    const keptBySlow = slow.end - slow.current + 1;
    const takenByNew = created.end - created.start + 1;
    assert.ok(takenByNew > keptBySlow * 4, `the new connection should take the bulk (${takenByNew} vs ${keptBySlow})`);
  });

  test('watchdog flags a stuck connection and one far slower than the others', () => {
    const w = new ConnectionWatchdog({ graceMs: 1000, stallMs: 3000, slowForMs: 2000, minRemaining: 0 });
    const now = 100_000;
    const fast = (i: number) => seg({ index: i, end: 50 * MB, openedAt: now - 10_000, lastDataAt: now, speedBps: 2 * MB });
    const stuck = seg({ index: 9, end: 50 * MB, openedAt: now - 10_000, lastDataAt: now - 5000, speedBps: 0 });
    const crawling = seg({ index: 8, end: 50 * MB, openedAt: now - 10_000, lastDataAt: now, speedBps: 50 * 1024 });
    const segments = [fast(1), fast(2), fast(3), stuck, crawling];

    assert.deepStrictEqual(w.check(segments, now).map((s) => s.index), [9], 'stuck one goes first, slow one is only watched');
    assert.deepStrictEqual(w.check(segments, now + 2500).map((s) => s.index), [9, 8]);
    crawling.restarts = 3; // already reopened enough times
    assert.deepStrictEqual(w.check(segments, now + 2600).map((s) => s.index), [9]);
  });

  test('per-server limit hands out slots in order and gives up on abort', async () => {
    const lim = new HostConnectionLimiter(2);
    const a = await lim.acquire('h');
    const b = await lim.acquire('h');
    assert.ok(a && b);
    let thirdGot = false;
    const third = lim.acquire('h').then((r) => { thirdGot = true; return r; });
    const ctrl = new AbortController();
    const fourth = lim.acquire('h', ctrl.signal);
    assert.strictEqual(lim.activeFor('other'), 0, 'other servers are not affected');
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(thirdGot, false);
    a!();
    const c = await third;
    assert.ok(c, 'third gets the freed slot');
    ctrl.abort();
    assert.strictEqual(await fourth, null);
    b!();
    c!();
    assert.strictEqual(lim.activeFor('h'), 0);
  });

  test('8 connections with a per-server cap of 2 never open more than 2 at once', async () => {
    server.maxActive = 0;
    const task = new DownloadTask({
      id: 'cap-2',
      url: `http://127.0.0.1:${server.port}/slow`,
      saveDirectory: saveDir,
      filename: 'cap.dat',
      tempDirectory: tempDir,
      connectionsLimit: 8,
      hostLimiter: new HostConnectionLimiter(2),
    });
    await task.start();
    assert.strictEqual(task.status, 'completed', task.errorMessage);
    assert.ok(server.maxActive <= 2, `server saw ${server.maxActive} connections at once`);
    assert.strictEqual(await FileHasher.compute(task.savePath, 'sha256'), server.hash);
  });

  test('a stuck connection is reopened instead of waiting for the network timeout', async () => {
    const task = new DownloadTask({
      id: 'stall',
      url: `http://127.0.0.1:${server.port}/stall-once`,
      saveDirectory: saveDir,
      filename: 'stall.dat',
      tempDirectory: tempDir,
      connectionsLimit: 4,
      watchdog: { graceMs: 300, stallMs: 1200, minRemaining: 0 },
    });
    let restarts = 0;
    task.on('connection_restarted', () => restarts++);
    const t0 = Date.now();
    await task.start();
    assert.strictEqual(task.status, 'completed', task.errorMessage);
    assert.ok(restarts >= 1, 'the stuck connection should have been reopened');
    assert.ok(Date.now() - t0 < 15_000, 'should not wait for the 25 s socket timeout');
    assert.strictEqual(await FileHasher.compute(task.savePath, 'sha256'), server.hash);
  });

  test('a server that refuses extra connections (429) is served with fewer, not hammered', async () => {
    server.refused = 0;
    const task = new DownloadTask({
      id: 'limit2',
      url: `http://127.0.0.1:${server.port}/limit2`,
      saveDirectory: saveDir,
      filename: 'limit2.dat',
      tempDirectory: tempDir,
      connectionsLimit: 6,
    });
    let limited = 0;
    task.on('connection_limited', () => limited++);
    await task.start();
    assert.strictEqual(task.status, 'completed', task.errorMessage);
    assert.ok(limited >= 1, 'extra connections should have stepped back');
    assert.ok(server.refused < 40, `too many refused attempts: ${server.refused}`);
    assert.strictEqual(await FileHasher.compute(task.savePath, 'sha256'), server.hash);
  });
});
