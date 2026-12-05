import { test, describe } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocketBridge } from '../src/ws-bridge.ts';

describe('Staged files (media the extension reads inside the page)', () => {
  test('upload needs the token, then the engine can fetch it whole and by ranges', async () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-staged-'));
    const bridge = new WebSocketBridge({ port: 0, configDir });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    const bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

    try {
      // Without token or extension origin: refused
      const anon = await fetch(`${base}/api/stage`, { method: 'POST', body: bytes, headers: { Connection: 'close' } });
      assert.strictEqual(anon.status, 401);

      // From a web page: refused before anything else
      const page = await fetch(`${base}/api/stage`, {
        method: 'POST',
        body: bytes,
        headers: { Origin: 'https://web.whatsapp.com', 'X-TurboGet-Token': bridge.token, Connection: 'close' },
      });
      assert.strictEqual(page.status, 403);

      const up = await fetch(`${base}/api/stage`, {
        method: 'POST',
        body: bytes,
        headers: { 'Content-Type': 'video/mp4', 'X-TurboGet-Token': bridge.token, Connection: 'close' },
      });
      assert.strictEqual(up.status, 200);
      const { path: stagedPath, size } = (await up.json()) as { path: string; size: number };
      assert.match(stagedPath, /^\/api\/staged\/[a-f0-9]{32}$/);
      assert.strictEqual(size, bytes.length);

      // Whole file, no token needed (the engine fetches it like any URL)
      const whole = await fetch(`${base}${stagedPath}`, { headers: { Connection: 'close' } });
      assert.strictEqual(whole.status, 200);
      assert.strictEqual(whole.headers.get('content-type'), 'video/mp4');
      assert.deepStrictEqual(Buffer.from(await whole.arrayBuffer()), bytes);

      // Ranged probe and segment, as the engine does
      const probe = await fetch(`${base}${stagedPath}`, { headers: { Range: 'bytes=0-0', Connection: 'close' } });
      assert.strictEqual(probe.status, 206);
      assert.strictEqual(probe.headers.get('content-range'), `bytes 0-0/${bytes.length}`);
      await probe.arrayBuffer();

      const seg = await fetch(`${base}${stagedPath}`, { headers: { Range: 'bytes=1000-1999', Connection: 'close' } });
      assert.strictEqual(seg.status, 206);
      assert.deepStrictEqual(Buffer.from(await seg.arrayBuffer()), bytes.subarray(1000, 2000));

      const tail = await fetch(`${base}${stagedPath}`, { headers: { Range: 'bytes=4500-', Connection: 'close' } });
      assert.deepStrictEqual(Buffer.from(await tail.arrayBuffer()), bytes.subarray(4500));

      const beyond = await fetch(`${base}${stagedPath}`, { headers: { Range: 'bytes=9000-', Connection: 'close' } });
      assert.strictEqual(beyond.status, 416);
      await beyond.arrayBuffer();

      // Unknown id: 404
      const missing = await fetch(`${base}/api/staged/${'0'.repeat(32)}`, { headers: { Connection: 'close' } });
      assert.strictEqual(missing.status, 404);
      await missing.arrayBuffer();
    } finally {
      await bridge.stop();
      fs.rmSync(configDir, { recursive: true, force: true });
    }

    // Stopping the bridge forgets staged files (and deletes them)
    const again = new WebSocketBridge({ port: 0, configDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tg-staged-')) });
    const port2 = await again.start();
    const gone = await fetch(`http://127.0.0.1:${port2}/api/staged/${'a'.repeat(32)}`, { headers: { Connection: 'close' } });
    assert.strictEqual(gone.status, 404);
    await gone.arrayBuffer();
    await again.stop();
  });
});
