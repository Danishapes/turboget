// Publishes the built Windows installer as a GitHub release; every installed TurboGet picks it up
// by itself (see apps/desktop/src/main/updater.ts).
//
//   1. raise "version" in apps/desktop/package.json
//   2. npm run build:installer
//   3. copy the Linux zip (npm run build:installer:linux, on Linux) into release/installer
//   4. npm run publish:release            (--dry-run: only show it; --sin-linux: Windows only)
//
// Token: GITHUB_TOKEN, or the one Git already uses for github.com (Git Credential Manager).
// Release notes: the CHANGELOG.md sections written since the previous release.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = 'Danishapes/turboget';
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dryRun = process.argv.includes('--dry-run');

const version = JSON.parse(fs.readFileSync(path.join(rootDir, 'apps', 'desktop', 'package.json'), 'utf-8')).version;
const tag = `v${version}`;
const installer = path.join(rootDir, 'release', 'installer', `TurboGet_Installer_${tag}.exe`);
const shaFile = `${installer}.sha256`;

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(installer) || !fs.existsSync(shaFile)) fail(`Falta ${path.basename(installer)} (o su .sha256): ejecuta antes "npm run build:installer".`);
// Linux package (built on Linux: npm run build:installer:linux), copied next to the .exe. Optional.
const linuxZip = path.join(rootDir, 'release', 'installer', `TurboGet_v${version}_Linux.zip`);
const withLinux = fs.existsSync(linuxZip);
if (!withLinux && !process.argv.includes('--sin-linux')) {
  fail(`Falta ${path.basename(linuxZip)}. Cópialo a release/installer o publica solo Windows con --sin-linux.`);
}
const assets = [installer, shaFile, ...(withLinux ? [linuxZip] : [])];

function git(...args) {
  return execFileSync('git', args, { cwd: rootDir, encoding: 'utf-8' }).trim();
}
if (git('status', '--porcelain', '--untracked-files=no')) fail('Hay cambios sin commit: súbelos antes de publicar.');
const commit = git('rev-parse', 'HEAD');

function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  const out = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf-8' });
  const pass = out.split(/\r?\n/).find((l) => l.startsWith('password='));
  if (!pass) fail('No hay token de GitHub (define GITHUB_TOKEN).');
  return pass.slice('password='.length);
}

const auth = dryRun ? '' : token();
async function api(method, url, body, headers = {}) {
  const res = await fetch(url.startsWith('http') ? url : `https://api.github.com${url}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'TurboGet-Release',
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...headers,
    },
    body,
  });
  const text = await res.text();
  if (!res.ok && res.status !== 404) fail(`${method} ${url}: HTTP ${res.status} ${text.slice(0, 300)}`);
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

/**
 * Public notes, seen by everyone: docs/releases/v<version>.md if written (neutral product tone),
 * otherwise the CHANGELOG sections ("## YYYY-MM-DD — ...") dated on or after the previous release.
 */
function releaseNotes(sinceIso) {
  const written = path.join(rootDir, 'docs', 'releases', `${tag}.md`);
  if (fs.existsSync(written)) return fs.readFileSync(written, 'utf-8').trim();
  const log = fs.readFileSync(path.join(rootDir, 'CHANGELOG.md'), 'utf-8');
  const since = sinceIso ? sinceIso.slice(0, 10) : '0000-00-00';
  const sections = log.split(/\r?\n(?=## )/).filter((s) => /^## \d{4}-\d{2}-\d{2}/.test(s));
  const picked = sections.filter((s) => s.slice(3, 13) >= since);
  return picked.join('\n\n').trim() || `TurboGet ${version}`;
}

const previous = await api('GET', `/repos/${REPO}/releases/latest`);
if (previous.status !== 404 && previous.json?.tag_name === tag) fail(`${tag} ya está publicada. Sube la versión en apps/desktop/package.json.`);
const notes = releaseNotes(previous.json?.published_at);

console.log(`Versión: ${tag} (commit ${commit.slice(0, 7)})`);
for (const f of assets) console.log(`Archivo: ${path.basename(f)} (${(fs.statSync(f).size / 1048576).toFixed(1)} MB)`);
console.log(`Notas:\n${notes}\n`);
if (dryRun) {
  console.log('(--dry-run: no se publicó nada)');
  process.exit(0);
}

const created = await api('POST', `/repos/${REPO}/releases`, JSON.stringify({
  tag_name: tag,
  target_commitish: commit,
  name: `TurboGet ${version}`,
  body: notes,
  draft: true, // assets first; it only goes public (and reaches users) once everything is uploaded
}));
const release = created.json;

for (const file of assets) {
  const name = path.basename(file);
  console.log(`Subiendo ${name}...`);
  const uploadUrl = release.upload_url.replace(/\{.*\}$/, '') + `?name=${encodeURIComponent(name)}`;
  await api('POST', uploadUrl, fs.readFileSync(file), { 'Content-Type': 'application/octet-stream' });
}

await api('PATCH', `/repos/${REPO}/releases/${release.id}`, JSON.stringify({ draft: false, make_latest: 'true' }));
console.log(`✔ Publicada: https://github.com/${REPO}/releases/tag/${tag}`);
