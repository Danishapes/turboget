import { test, describe } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ensureDir, ensureDirSync } from '../src/fs-utils.ts';

describe('ensureDir (destination folders)', () => {
  test('a drive root as destination does not fail (fs.mkdir recursive gives EPERM on Windows)', async () => {
    const root = path.parse(os.tmpdir()).root; // "C:\" on Windows, "/" elsewhere
    assert.doesNotThrow(() => ensureDirSync(root));
    await ensureDir(root);
  });

  test('creates every missing level and accepts existing folders', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-dir-'));
    try {
      const deep = path.join(tmp, 'Música', 'sub', 'otra');
      ensureDirSync(deep);
      assert.ok(fs.statSync(deep).isDirectory());
      ensureDirSync(deep); // already there
      const deep2 = path.join(tmp, 'a', 'b');
      await ensureDir(deep2);
      assert.ok(fs.statSync(deep2).isDirectory());
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
