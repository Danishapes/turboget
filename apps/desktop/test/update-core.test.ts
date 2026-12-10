import { test, describe } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { compareVersions, parseRelease, fetchLatestRelease, downloadInstaller } from '../src/main/update-core.ts';

const INSTALLER = crypto.randomBytes(300_000);
const SHA = crypto.createHash('sha256').update(INSTALLER).digest('hex');

/** Fake GitHub: /latest (release JSON), the installer and its .sha256. `tamper` serves other bytes. */
function startFakeGitHub(opts: { tamper?: boolean; sha?: string } = {}): Promise<{ base: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    if (req.url === '/latest') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        tag_name: 'v9.9.0', body: 'Notas', html_url: `${base}/page`,
        assets: [
          { name: 'TurboGet_v9.9.0_Linux.zip', size: 10, browser_download_url: `${base}/linux` },
          { name: 'TurboGet_Installer_v9.9.0.exe', size: INSTALLER.length, browser_download_url: `${base}/setup.exe` },
          { name: 'TurboGet_Installer_v9.9.0.exe.sha256', size: 100, browser_download_url: `${base}/setup.sha256` },
        ],
      }));
    } else if (req.url === '/setup.exe') {
      res.end(opts.tamper ? Buffer.alloc(INSTALLER.length, 1) : INSTALLER);
    } else if (req.url === '/setup.sha256') {
      res.end(`${opts.sha ?? SHA}  TurboGet_Installer_v9.9.0.exe\n`);
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({
      base: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      close: () => { server.closeAllConnections(); server.close(); },
    }))
  );
}

describe('Updater (GitHub releases)', () => {
  test('compares versions numerically, with or without "v"', () => {
    assert.ok(compareVersions('v1.10.0', '1.9.9') > 0);
    assert.ok(compareVersions('1.1.0', '1.1.1') < 0);
    assert.strictEqual(compareVersions('v1.1.0', '1.1.0'), 0);
    assert.ok(compareVersions('2.0', '1.99.99') > 0);
  });

  test('ignores drafts, prereleases and releases without a Windows installer', () => {
    assert.strictEqual(parseRelease({ tag_name: 'v2.0.0', draft: true, assets: [] }), null);
    assert.strictEqual(parseRelease({ tag_name: 'v2.0.0', prerelease: true, assets: [] }), null);
    assert.strictEqual(parseRelease({ tag_name: 'v2.0.0', assets: [{ name: 'TurboGet_v2.0.0_Linux.zip' }] }), null);
  });

  test('finds the installer and downloads it only when the SHA-256 matches', async () => {
    const gh = await startFakeGitHub();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-upd-'));
    try {
      const info = await fetchLatestRelease(`${gh.base}/latest`);
      assert.ok(info);
      assert.strictEqual(info!.version, '9.9.0');
      assert.strictEqual(info!.installerName, 'TurboGet_Installer_v9.9.0.exe');
      const file = await downloadInstaller(info!, dir);
      assert.deepStrictEqual(fs.readFileSync(file), INSTALLER);
      // Second check: reuses the verified file
      assert.strictEqual(await downloadInstaller(info!, dir), file);
    } finally {
      gh.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a tampered or broken download is thrown away, never left as an .exe', async () => {
    const gh = await startFakeGitHub({ tamper: true });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-upd-'));
    try {
      const info = await fetchLatestRelease(`${gh.base}/latest`);
      await assert.rejects(downloadInstaller(info!, dir), /no coincide/);
      assert.deepStrictEqual(fs.readdirSync(dir), []);
    } finally {
      gh.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('no release yet (404) is not an error', async () => {
    const gh = await startFakeGitHub();
    try {
      assert.strictEqual(await fetchLatestRelease(`${gh.base}/nothing`), null);
    } finally {
      gh.close();
    }
  });
});
