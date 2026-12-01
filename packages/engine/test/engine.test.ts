import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { MockHttpServer } from './mock-server.ts';
import { DownloadTask } from '../src/download-task.ts';
import { DynamicSegmenter } from '../src/segmenter.ts';
import { FileHasher } from '../src/hasher.ts';
import { DownloadEngine } from '../src/engine.ts';
import { sanitizeFilename } from '@turboget/shared';

describe('TurboGet Core Download Engine Tests', () => {
  let server: MockHttpServer;
  let serverUrl: string;
  let tempDir: string;
  let saveDir: string;

  before(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'turboget-test-temp-'));
    saveDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'turboget-test-save-'));
    server = new MockHttpServer({ fileSizeBytes: 3 * 1024 * 1024 }); // 3 MB test payload
    const port = await server.start();
    serverUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await server.stop();
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(saveDir, { recursive: true, force: true }).catch(() => {});
  });

  test('Sanitize filename handles path traversal and Windows reserved names', () => {
    assert.strictEqual(sanitizeFilename('../../con.txt'), '_con.txt');
    assert.strictEqual(sanitizeFilename('nul.exe'), '_nul.exe');
    assert.strictEqual(sanitizeFilename('normal-file.zip'), 'normal-file.zip');
    assert.strictEqual(sanitizeFilename('bad/name\\with:chars.pdf'), 'bad_name_with_chars.pdf');
  });

  test('DynamicSegmenter allocates uniform chunks and dynamically splits slowest chunk', () => {
    const totalBytes = 10 * 1024 * 1024; // 10 MB
    const segmenter = new DynamicSegmenter(totalBytes, 4, 1024 * 1024);
    segmenter.initializeUniform(4);

    assert.strictEqual(segmenter.segments.length, 4);
    assert.strictEqual(segmenter.segments[0].start, 0);
    assert.strictEqual(segmenter.segments[3].end, totalBytes - 1);

    // Simulate segment 0, 1, 2 finished, segment 3 still downloading
    segmenter.segments[0].status = 'completed';
    segmenter.segments[0].current = segmenter.segments[0].end + 1;
    segmenter.segments[1].status = 'completed';
    segmenter.segments[1].current = segmenter.segments[1].end + 1;
    segmenter.segments[2].status = 'completed';
    segmenter.segments[2].current = segmenter.segments[2].end + 1;

    segmenter.segments[3].status = 'downloading';
    segmenter.segments[3].current = segmenter.segments[3].start; // 0% progress on seg 3

    // When connection 0 becomes free, it should split segment 3 in half!
    const splitSeg = segmenter.trySplitSlowestSegment();
    assert.ok(splitSeg !== null, 'Segment 3 should have been split');
    assert.strictEqual(segmenter.segments.length, 5);
    assert.strictEqual(splitSeg.start, segmenter.segments[3].end + 1);
  });

  test('Multi-connection segmented download (8 connections) with 100% SHA-256 integrity', async () => {
    const task = new DownloadTask({
      id: 'task-multi-8',
      url: `${serverUrl}/standard-file`,
      saveDirectory: saveDir,
      filename: 'test-multi.dat',
      tempDirectory: tempDir,
      connectionsLimit: 8,
      hashExpected: server.testDataHash,
      hashAlgorithm: 'sha256',
    });

    let completed = false;
    task.on('completed', () => {
      completed = true;
    });

    await task.start();

    assert.strictEqual(completed, true, 'Task should complete successfully');
    assert.strictEqual(task.status, 'completed');
    assert.strictEqual(fs.existsSync(task.savePath), true);

    const actualHash = await FileHasher.compute(task.savePath, 'sha256');
    assert.strictEqual(actualHash, server.testDataHash, 'Downloaded file hash must match mock data exactly');
  });

  test('Pause and Resume without losing progress', async () => {
    const task = new DownloadTask({
      id: 'task-pause-resume',
      url: `${serverUrl}/standard-file`,
      saveDirectory: saveDir,
      filename: 'test-pause.dat',
      tempDirectory: tempDir,
      connectionsLimit: 4,
      speedLimitBps: 200 * 1024, // Throttle to ensure it is in-flight when paused
    });

    // Start download and pause while in-flight
    const startPromise = task.start();
    await new Promise((r) => setTimeout(r, 40));
    await task.pause();
    await startPromise.catch(() => {});
    assert.strictEqual(task.status, 'paused');

    // Remove throttle and resume the download to completion
    task.setSpeedLimit(0);
    await task.start();

    assert.strictEqual(task.status, 'completed');
    const actualHash = await FileHasher.compute(task.savePath, 'sha256');
    assert.strictEqual(actualHash, server.testDataHash, 'Resumed file must be byte-perfect');
  });

  test('Connection drop auto-retry with exponential backoff', async () => {
    server.dropCount = 0;
    const task = new DownloadTask({
      id: 'task-retry',
      url: `${serverUrl}/drop-once`,
      saveDirectory: saveDir,
      filename: 'test-retry.dat',
      tempDirectory: tempDir,
      connectionsLimit: 1,
      maxRetries: 3,
    });

    let retried = false;
    task.on('retrying', (info) => {
      retried = true;
      assert.strictEqual(info.attempt, 1);
    });

    await task.start();

    assert.strictEqual(retried, true, 'Download should have triggered a retry on socket drop');
    assert.strictEqual(task.status, 'completed');
    const actualHash = await FileHasher.compute(task.savePath, 'sha256');
    assert.strictEqual(actualHash, server.testDataHash);
  });

  test('Fallback to single connection for non-Range servers', async () => {
    const task = new DownloadTask({
      id: 'task-no-range',
      url: `${serverUrl}/no-range`,
      saveDirectory: saveDir,
      filename: 'test-no-range.dat',
      tempDirectory: tempDir,
      connectionsLimit: 8,
    });

    await task.start();

    assert.strictEqual(task.status, 'completed');
    const actualHash = await FileHasher.compute(task.savePath, 'sha256');
    assert.strictEqual(actualHash, server.testDataHash);
  });

  test('HTTP Redirection chain resolution (302 -> 301 -> 200)', async () => {
    const task = new DownloadTask({
      id: 'task-redirect',
      url: `${serverUrl}/redirect-1`,
      saveDirectory: saveDir,
      filename: 'test-redirect.dat',
      tempDirectory: tempDir,
    });

    await task.start();

    assert.strictEqual(task.status, 'completed');
    const actualHash = await FileHasher.compute(task.savePath, 'sha256');
    assert.strictEqual(actualHash, server.testDataHash);
  });

  test('HTTP Basic Authentication support', async () => {
    const task = new DownloadTask({
      id: 'task-auth',
      url: `${serverUrl}/auth-file`,
      saveDirectory: saveDir,
      filename: 'test-auth.dat',
      tempDirectory: tempDir,
      auth: {
        username: 'turbouser',
        password: 'secret123',
      },
    });

    await task.start();

    assert.strictEqual(task.status, 'completed');
    const actualHash = await FileHasher.compute(task.savePath, 'sha256');
    assert.strictEqual(actualHash, server.testDataHash);
  });

  test('Duplicate file resolution with rename policy', async () => {
    const existingFile = path.join(saveDir, 'duplicate-test.dat');
    await fs.promises.writeFile(existingFile, 'Existing contents');

    const task = new DownloadTask({
      id: 'task-duplicate',
      url: `${serverUrl}/standard-file`,
      saveDirectory: saveDir,
      filename: 'duplicate-test.dat',
      tempDirectory: tempDir,
      onDuplicate: 'rename',
    });

    await task.start();

    assert.strictEqual(task.status, 'completed');
    assert.strictEqual(path.basename(task.savePath), 'duplicate-test (1).dat');
    assert.strictEqual(fs.existsSync(existingFile), true);
    assert.strictEqual(fs.existsSync(task.savePath), true);
  });

  test('RateLimiter accurately throttles download throughput', async () => {
    // 500 KB/s on 500 KB payload -> should take at least ~800-1000ms
    const startTime = Date.now();
    const task = new DownloadTask({
      id: 'task-rate-limit',
      url: `${serverUrl}/standard-file`,
      saveDirectory: saveDir,
      filename: 'test-throttled.dat',
      tempDirectory: tempDir,
      connectionsLimit: 2,
      speedLimitBps: 1500 * 1024, // 1.5 MB/s
    });

    await task.start();
    const elapsed = Date.now() - startTime;

    assert.strictEqual(task.status, 'completed');
    assert.ok(elapsed >= 500, `Throttled download should take at least 500ms, took ${elapsed}ms`);
  });

  test('Refresh download address resumes expired link cleanly', async () => {
    const task = new DownloadTask({
      id: 'task-refresh-url',
      url: `${serverUrl}/expired-file`,
      saveDirectory: saveDir,
      filename: 'test-refresh.dat',
      tempDirectory: tempDir,
      maxRetries: 1,
    });

    // Start with expired URL
    let errorCaught = false;
    try {
      await task.start();
    } catch {
      errorCaught = true;
    }

    assert.strictEqual(errorCaught, true);
    assert.strictEqual(task.status, 'error');

    // User refreshes download address to working URL
    task.refreshUrl(`${serverUrl}/standard-file`);
    assert.strictEqual(task.url, `${serverUrl}/standard-file`);

    // Resume from current progress
    await task.start();
    assert.strictEqual(task.status, 'completed');
    const actualHash = await FileHasher.compute(task.savePath, 'sha256');
    assert.strictEqual(actualHash, server.testDataHash);
  });

  test('DownloadEngine coordinator manages concurrency queue', async () => {
    const engine = new DownloadEngine({
      defaultSaveDirectory: saveDir,
      tempDirectory: tempDir,
      maxConcurrentDownloads: 2,
    });

    const task1 = engine.addDownload({
      id: 'engine-task-1',
      url: `${serverUrl}/standard-file`,
      filename: 'engine-1.dat',
      autoStart: true,
    });

    const task2 = engine.addDownload({
      id: 'engine-task-2',
      url: `${serverUrl}/standard-file`,
      filename: 'engine-2.dat',
      autoStart: true,
    });

    const task3 = engine.addDownload({
      id: 'engine-task-3',
      url: `${serverUrl}/standard-file`,
      filename: 'engine-3.dat',
      autoStart: true,
    });

    // Task 1 and 2 start downloading, Task 3 is queued
    assert.strictEqual(engine.getAllTasks().length, 3);

    // Wait for all to complete
    await new Promise<void>((resolve) => {
      let completedCount = 0;
      engine.on('task_completed', () => {
        completedCount++;
        if (completedCount === 3) resolve();
      });
    });

    assert.strictEqual(task1.status, 'completed');
    assert.strictEqual(task2.status, 'completed');
    assert.strictEqual(task3.status, 'completed');
    engine.destroy();
  });
});
