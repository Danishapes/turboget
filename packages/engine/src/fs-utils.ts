import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Creates a folder and any missing parents.
 *
 * Not fs.mkdir({ recursive: true }): on Windows it fails with EPERM on a drive root ("E:\"),
 * even though the root exists, so choosing a whole drive as destination lost the download.
 * Here only the folders that are really missing are created, never the root itself.
 */
export function ensureDirSync(dir: string): void {
  const missing: string[] = [];
  let cur = path.resolve(dir);
  while (!fs.existsSync(cur)) {
    missing.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break; // a drive/root that does not exist: mkdirSync below reports it
    cur = parent;
  }
  for (const d of missing.reverse()) {
    try {
      fs.mkdirSync(d);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
}

export async function ensureDir(dir: string): Promise<void> {
  const missing: string[] = [];
  let cur = path.resolve(dir);
  while (!(await exists(cur))) {
    missing.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  for (const d of missing.reverse()) {
    try {
      await fs.promises.mkdir(d);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
}

function exists(p: string): Promise<boolean> {
  return fs.promises.access(p).then(() => true, () => false);
}
