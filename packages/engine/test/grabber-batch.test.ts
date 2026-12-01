import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert';
import * as http from 'node:http';
import { BatchUrlExpander } from '../src/batch-expander.ts';
import { SiteGrabber } from '../src/site-grabber.ts';
import { MirrorCoordinator } from '../src/mirror-coordinator.ts';

describe('TurboGet Phase 7: Batch Downloads, Site Grabber & Mirrors Tests', () => {
  test('BatchUrlExpander expands padded numeric and alphabetic ranges', () => {
    // 1. Padded numeric range
    const pattern1 = 'https://example.com/assets/img_[001-004].png';
    assert.strictEqual(BatchUrlExpander.hasPattern(pattern1), true);
    const urls1 = BatchUrlExpander.expand(pattern1);

    assert.deepStrictEqual(urls1, [
      'https://example.com/assets/img_001.png',
      'https://example.com/assets/img_002.png',
      'https://example.com/assets/img_003.png',
      'https://example.com/assets/img_004.png',
    ]);

    // 2. Alphabetic range
    const pattern2 = 'https://cdn.example.com/book/vol_[a-c].pdf';
    const urls2 = BatchUrlExpander.expand(pattern2);
    assert.deepStrictEqual(urls2, [
      'https://cdn.example.com/book/vol_a.pdf',
      'https://cdn.example.com/book/vol_b.pdf',
      'https://cdn.example.com/book/vol_c.pdf',
    ]);

    // 3. Decreasing numeric range
    const pattern3 = 'https://example.com/data_[05-03].csv';
    const urls3 = BatchUrlExpander.expand(pattern3);
    assert.deepStrictEqual(urls3, [
      'https://example.com/data_05.csv',
      'https://example.com/data_04.csv',
      'https://example.com/data_03.csv',
    ]);

    // 4. URL without pattern
    assert.strictEqual(BatchUrlExpander.hasPattern('https://example.com/normal.zip'), false);
    assert.deepStrictEqual(BatchUrlExpander.expand('https://example.com/normal.zip'), [
      'https://example.com/normal.zip',
    ]);
  });

  test('SiteGrabber crawls HTML links, respects depth limits, and applies extension filters', async () => {
    // Setup local HTTP server with linked HTML pages and assets
    const server = http.createServer((req, res) => {
      const url = req.url ?? '/';
      if (url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
          <html>
            <body>
              <a href="/subpage.html">Go to Subpage</a>
              <a href="/downloads/manual.pdf">User Manual</a>
              <img src="/images/banner.jpg" />
              <video src="/videos/intro.mp4"></video>
            </body>
          </html>
        `);
      } else if (url === '/subpage.html') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
          <html>
            <body>
              <a href="/downloads/archive.zip">Project Archive</a>
              <a href="/">Back to home (Loop test)</a>
            </body>
          </html>
        `);
      } else {
        // Dummy binary asset
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(Buffer.from('DUMMY_ASSET_CONTENT'));
      }
    });

    const port = await new Promise<number>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve((server.address() as any).port);
      });
    });

    const baseUrl = `http://127.0.0.1:${port}/`;

    // 1. Crawl depth 0 (only home page) filtering for .pdf and .mp4
    const grabberDepth0 = new SiteGrabber({
      startUrl: baseUrl,
      maxDepth: 0,
      extensionFilters: ['.pdf', '.mp4'],
    });

    const files0 = await grabberDepth0.crawl();
    assert.strictEqual(files0.length, 2);
    assert.ok(files0.some((f) => f.filename.endsWith('.pdf')));
    assert.ok(files0.some((f) => f.filename.endsWith('.mp4')));
    // Should NOT find archive.zip because it is on subpage (depth 1)
    assert.strictEqual(files0.some((f) => f.filename.endsWith('.zip')), false);

    // 2. Crawl depth 1 (includes subpage.html)
    const grabberDepth1 = new SiteGrabber({
      startUrl: baseUrl,
      maxDepth: 1,
      extensionFilters: ['.zip'],
    });

    const files1 = await grabberDepth1.crawl();
    assert.strictEqual(files1.length, 1);
    assert.strictEqual(files1[0].filename, 'archive.zip');

    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test('MirrorCoordinator fails over to secondary mirrors upon error', () => {
    const primary = 'https://mirror1.example.com/file.iso';
    const mirrors = [
      'https://mirror2.example.com/file.iso',
      'https://mirror3.example.com/file.iso',
    ];

    const coord = new MirrorCoordinator(primary, mirrors);
    assert.strictEqual(coord.getTotalMirrors(), 3);
    assert.strictEqual(coord.getActiveUrl(), primary);
    assert.strictEqual(coord.hasMoreMirrors(), true);

    // Failure on primary
    const switched1 = coord.switchToNextMirror('HTTP 404 Not Found');
    assert.strictEqual(switched1, 'https://mirror2.example.com/file.iso');
    assert.strictEqual(coord.getActiveUrl(), 'https://mirror2.example.com/file.iso');
    assert.strictEqual(coord.getMirrorIndex(), 1);

    // Failure on mirror 2
    const switched2 = coord.switchToNextMirror('Timeout');
    assert.strictEqual(switched2, 'https://mirror3.example.com/file.iso');
    assert.strictEqual(coord.hasMoreMirrors(), false);

    // Failure on mirror 3 (exhausted)
    const exhausted = coord.switchToNextMirror('Connection Refused');
    assert.strictEqual(exhausted, null);
  });
});
