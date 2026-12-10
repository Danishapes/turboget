// Compiles the Windows installer with the version from apps/desktop/package.json and writes its
// SHA-256 next to it (the in-app updater checks it before running a downloaded installer).
// Run after `npm run package:portable` (that is what `npm run build:installer` does).
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(fs.readFileSync(path.join(rootDir, 'apps', 'desktop', 'package.json'), 'utf-8')).version;
const iscc = path.join(rootDir, 'node_modules', 'innosetup-compiler', 'bin', 'ISCC.exe');

console.log(`Compilando el instalador de TurboGet ${version}...`);
execFileSync(iscc, [`/DMyAppVersion=${version}`, path.join(rootDir, 'scripts', 'installer.iss')], { stdio: 'inherit' });

const installer = path.join(rootDir, 'release', 'installer', `TurboGet_Installer_v${version}.exe`);
const hash = crypto.createHash('sha256');
const fd = fs.openSync(installer, 'r');
const buf = Buffer.alloc(8 * 1024 * 1024);
let n;
while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
fs.closeSync(fd);
const sha = hash.digest('hex');
fs.writeFileSync(`${installer}.sha256`, `${sha}  ${path.basename(installer)}\n`);
console.log(`Listo: ${installer}\nSHA-256: ${sha}`);
