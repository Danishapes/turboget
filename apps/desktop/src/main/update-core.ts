import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { Readable } from 'node:stream';

/**
 * Update channel: the GitHub releases of the public repo (where people download TurboGet).
 * No server of our own: a release with a higher version and a "TurboGet_Installer_vX.Y.Z.exe"
 * (plus its ".sha256") is all an installed TurboGet needs to update itself.
 * No Electron here, so it can be tested with plain Node.
 */
export const RELEASES_API = 'https://api.github.com/repos/Danishapes/turboget/releases/latest';
export const RELEASES_PAGE = 'https://github.com/Danishapes/turboget/releases/latest';

export interface ReleaseInfo {
  version: string;
  notes: string;
  pageUrl: string;
  installerName: string;
  installerUrl: string;
  installerSize: number;
  /** URL of "<installer>.sha256"; without it the download is not trusted. */
  shaUrl?: string;
}

/** "v1.10.0" vs "1.9.3": >0 if a is newer, <0 if older, 0 if equal. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.trim().replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((p) => parseInt(p, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Picks the Windows installer of a GitHub "release" JSON (null if it has none). */
export function parseRelease(json: any): ReleaseInfo | null {
  if (!json || typeof json.tag_name !== 'string' || json.draft || json.prerelease) return null;
  const version = json.tag_name.replace(/^v/i, '');
  const assets: any[] = Array.isArray(json.assets) ? json.assets : [];
  const installer = assets.find((a) => /^TurboGet_Installer_v[\d.]+\.exe$/i.test(a?.name ?? ''));
  if (!installer) return null;
  const sha = assets.find((a) => a?.name === `${installer.name}.sha256`);
  return {
    version,
    notes: String(json.body ?? ''),
    pageUrl: String(json.html_url ?? RELEASES_PAGE),
    installerName: installer.name,
    installerUrl: installer.browser_download_url,
    installerSize: Number(installer.size) || 0,
    shaUrl: sha?.browser_download_url,
  };
}

type FetchLike = typeof fetch;

export async function fetchLatestRelease(apiUrl = RELEASES_API, fetchImpl: FetchLike = fetch): Promise<ReleaseInfo | null> {
  const res = await fetchImpl(apiUrl, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TurboGet-Updater' },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404) return null; // no release yet
  if (!res.ok) throw new Error(`GitHub respondió HTTP ${res.status}`);
  return parseRelease(await res.json());
}

/**
 * Downloads the installer into `dir` and checks its size and SHA-256 before giving it out.
 * Returns the final path; a half or tampered download never gets that name.
 */
export async function downloadInstaller(info: ReleaseInfo, dir: string, fetchImpl: FetchLike = fetch): Promise<string> {
  if (!info.shaUrl) throw new Error('La versión publicada no trae su .sha256');
  fs.mkdirSync(dir, { recursive: true });
  const finalPath = path.join(dir, info.installerName);

  const shaRes = await fetchImpl(info.shaUrl, { headers: { 'User-Agent': 'TurboGet-Updater' }, signal: AbortSignal.timeout(20_000) });
  if (!shaRes.ok) throw new Error(`No se pudo leer el .sha256 (HTTP ${shaRes.status})`);
  const expected = (await shaRes.text()).trim().split(/\s+/)[0]?.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected ?? '')) throw new Error('El .sha256 publicado no es válido');

  // Already downloaded on an earlier check?
  if (fs.existsSync(finalPath) && (await sha256File(finalPath)) === expected) return finalPath;

  const res = await fetchImpl(info.installerUrl, { headers: { 'User-Agent': 'TurboGet-Updater' }, signal: AbortSignal.timeout(30 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`No se pudo descargar la actualización (HTTP ${res.status})`);

  const partPath = `${finalPath}.part`;
  const hash = crypto.createHash('sha256');
  let size = 0;
  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(partPath);
    const body = Readable.fromWeb(res.body as any);
    body.on('data', (chunk: Buffer) => {
      hash.update(chunk);
      size += chunk.length;
    });
    body.on('error', reject);
    out.on('error', reject);
    out.on('finish', resolve);
    body.pipe(out);
  });

  const got = hash.digest('hex');
  if ((info.installerSize && size !== info.installerSize) || got !== expected) {
    fs.rmSync(partPath, { force: true });
    throw new Error('La actualización descargada no coincide con la publicada (se descartó)');
  }
  fs.rmSync(finalPath, { force: true });
  fs.renameSync(partPath, finalPath);
  return finalPath;
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (c) => hash.update(c))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}
