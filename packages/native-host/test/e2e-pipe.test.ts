import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { DownloadEngine } from '@turboget/engine';
import { DesktopIpcServer } from '../../../apps/desktop/src/main/ipc-server.ts';

describe('Desktop IPC & Named Pipe Integration Tests', () => {
  // A private pipe name: the real one may belong to a TurboGet that is open on this PC.
  const suffix = `${process.pid}-${Date.now()}`;
  const PIPE_NAME = process.platform === 'win32'
    ? `\\\\.\\pipe\\turboget-ipc-test-${suffix}`
    : path.join(os.tmpdir(), `turboget-ipc-test-${suffix}.sock`);

  let engine: DownloadEngine;
  let ipcServer: DesktopIpcServer;
  let tempDir: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-e2e-'));
    engine = new DownloadEngine({
      defaultSaveDirectory: tempDir,
      tempDirectory: tempDir,
      defaultConnections: 4,
      maxConcurrentDownloads: 2,
    });

    ipcServer = new DesktopIpcServer(engine, () => null, (data) => {
      const task = engine.addDownload({ id: `dl-${Date.now()}`, url: data.url, filename: data.filename, connectionsLimit: data.connections, autoStart: false });
      return { success: true, id: task.id };
    }, { pipePath: PIPE_NAME, configDir: tempDir, bridgePort: 0 });
    await ipcServer.start();
  });

  after(async () => {
    await ipcServer.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('IPC Pipe responds to ping action', async () => {
    const client = net.createConnection(PIPE_NAME);
    const responsePromise = new Promise<any>((resolve) => {
      client.on('data', (data) => {
        const parsed = JSON.parse(data.toString('utf-8').trim());
        resolve(parsed);
      });
    });

    client.write(JSON.stringify({ action: 'ping' }) + '\n');
    const res = await responsePromise;
    client.destroy();

    assert.strictEqual(res.action, 'pong');
    assert.strictEqual(res.version, '1.0.0');
  });

  test('IPC Pipe adds download directly to engine and returns task id', async () => {
    const client = net.createConnection(PIPE_NAME);
    const responsePromise = new Promise<any>((resolve) => {
      client.on('data', (data) => {
        const parsed = JSON.parse(data.toString('utf-8').trim());
        resolve(parsed);
      });
    });

    const payload = {
      action: 'add_download',
      url: 'https://example.com/e2e-test-file.zip',
      filename: 'e2e-test-file.zip',
      connections: 6,
    };

    client.write(JSON.stringify(payload) + '\n');
    const res = await responsePromise;
    client.destroy();

    assert.strictEqual(res.success, true);
    assert.ok(res.id, 'Should return a valid task id');

    // Verify task exists in engine
    const tasks = engine.getAllTasks();
    const found = tasks.find((t) => t.id === res.id);
    assert.ok(found, 'Task should be present in engine tasks list');
    assert.strictEqual(found?.url, 'https://example.com/e2e-test-file.zip');
    assert.strictEqual(found?.filename, 'e2e-test-file.zip');
  });
});
