import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert';
import { NativeMessagingProtocol } from '../src/native-protocol.ts';
import { WebSocketBridge } from '../src/ws-bridge.ts';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

describe('TurboGet Native Messaging & OS Bridge Tests', () => {
  test('NativeMessagingProtocol encodes and decodes 4-byte length-prefixed JSON frames', () => {
    const protocol = new NativeMessagingProtocol();
    const payload = { action: 'add_download', url: 'https://example.com/file.zip', connections: 8 };

    // Format binary frame
    const framedBuffer = NativeMessagingProtocol.formatMessage(payload);

    // Verify 4-byte header length matches JSON string length
    const jsonLength = Buffer.byteLength(JSON.stringify(payload), 'utf-8');
    assert.strictEqual(framedBuffer.readUInt32LE(0), jsonLength);

    // Feed buffer to protocol decoder
    const decoded = protocol.feed(framedBuffer);
    assert.strictEqual(decoded.length, 1);
    assert.deepStrictEqual(decoded[0], payload);
  });

  test('NativeMessagingProtocol handles chunked and split buffer streams', () => {
    const protocol = new NativeMessagingProtocol();
    const payload = { action: 'ping', test: 'stream-chunking-test' };
    const framed = NativeMessagingProtocol.formatMessage(payload);

    // Feed first 6 bytes
    const part1 = framed.subarray(0, 6);
    const res1 = protocol.feed(part1);
    assert.strictEqual(res1.length, 0, 'Incomplete frame should yield 0 messages');

    // Feed remaining bytes
    const part2 = framed.subarray(6);
    const res2 = protocol.feed(part2);
    assert.strictEqual(res2.length, 1, 'Completed frame should yield 1 message');
    assert.deepStrictEqual(res2[0], payload);
  });

  test('WebSocketBridge enforces token authentication and defense against unauthorized origins', async () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-bridge-'));
    const bridge = new WebSocketBridge({ port: 0, configDir }); // auto-port, never the real ~/.turboget
    const port = await bridge.start();

    // 1. Mutating request without token -> 401 Unauthorized (ping stays open for extension discovery)
    const unauthRes = await fetch(`http://127.0.0.1:${port}/api/add_download`, {
      method: 'POST',
      headers: { Connection: 'close' },
      body: '{}',
    });
    assert.strictEqual(unauthRes.status, 401);

    // 2. Request with invalid Origin -> 403 Forbidden (CSRF Defense)
    const csrfRes = await fetch(`http://127.0.0.1:${port}/api/ping?token=${bridge.token}`, {
      headers: { Origin: 'https://evil-site.com', Connection: 'close' },
    });
    assert.strictEqual(csrfRes.status, 403);

    // 3. Request with chrome-extension Origin and valid token -> 200 OK
    const validRes = await fetch(`http://127.0.0.1:${port}/api/ping?token=${bridge.token}`, {
      headers: { Origin: 'chrome-extension://abcdefghijklm', Connection: 'close' },
    });
    assert.strictEqual(validRes.status, 200);
    const data = await validRes.json();
    assert.strictEqual(data.status, 'pong');

    // 4. Add download via local HTTP bridge
    const addRes = await fetch(`http://127.0.0.1:${port}/api/add_download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TurboGet-Token': bridge.token,
        Origin: 'chrome-extension://abcdefghijklm',
        Connection: 'close',
      },
      body: JSON.stringify({
        url: 'https://example.com/captured-file.zip',
        filename: 'captured-file.zip',
      }),
    });

    assert.strictEqual(addRes.status, 200);
    const addData = await addRes.json();
    assert.strictEqual(addData.success, true);
    assert.strictEqual(addData.queued, true);

    await bridge.stop();
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  test('WebSocketBridge reports when the browser extension checks in (for the tutorial)', async () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-bridge-'));
    let pings = 0;
    const bridge = new WebSocketBridge({ port: 0, configDir, onExtensionPing: () => pings++ });
    const port = await bridge.start();
    try {
      // A local tool without an Origin is not the extension.
      await (await fetch(`http://127.0.0.1:${port}/api/ping`, { headers: { Connection: 'close' } })).text();
      assert.strictEqual(pings, 0);
      // A web page is refused before it counts.
      await (await fetch(`http://127.0.0.1:${port}/api/ping`, { headers: { Origin: 'https://evil-site.com', Connection: 'close' } })).text();
      assert.strictEqual(pings, 0);
      await (await fetch(`http://127.0.0.1:${port}/api/ping`, { headers: { Origin: 'chrome-extension://abcdefghijklm', Connection: 'close' } })).text();
      assert.strictEqual(pings, 1);
    } finally {
      await bridge.stop();
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  });
});
