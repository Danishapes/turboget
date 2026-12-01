/**
 * Builds the Linux (x86_64) distribution of TurboGet and its self-extracting installer:
 *
 *   release/linux-unpacked/                                       the installed files
 *   release/installer/TurboGet_Installer_v<version>_linux_x64.run  single-file installer (+ .sha256)
 *
 * Run it on Linux (or WSL) after `npm run build`, or use `npm run build:installer:linux`.
 * Whatever is missing is downloaded once and its SHA-256 checked against the official sums:
 *   - Electron for Linux, same version as the desktop app   -> .cache/linux/
 *   - yt-dlp (standalone yt-dlp_linux build)                 -> tools/linux/yt-dlp
 *   - static ffmpeg (yt-dlp's FFmpeg build)                  -> tools/linux/ffmpeg
 * Drop your own binaries in tools/linux/ to skip those downloads.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktopDir = path.join(rootDir, 'apps', 'desktop');
const extDir = path.join(rootDir, 'apps', 'extension');
const linuxScripts = path.join(rootDir, 'scripts', 'linux');
const cacheDir = path.join(rootDir, '.cache', 'linux');
const toolsDir = path.join(rootDir, 'tools', 'linux');
const outDir = path.join(rootDir, 'release', 'linux-unpacked');
const installerDir = path.join(rootDir, 'release', 'installer');

const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
const YTDLP_SUMS = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS';
const FFMPEG_NAME = 'ffmpeg-master-latest-linux64-gpl.tar.xz';
const FFMPEG_URL = `https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/${FFMPEG_NAME}`;
const FFMPEG_SUMS = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256';

if (process.platform !== 'linux') {
  console.error('❌ El instalador de Linux se genera en Linux (o WSL): necesita tar, xz y permisos Unix.');
  process.exit(1);
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf-8'));
const desktopPkg = readJson(path.join(desktopDir, 'package.json'));
const version = desktopPkg.version;
const electronPkg = path.join(rootDir, 'node_modules', 'electron', 'package.json');
const electronVersion = fs.existsSync(electronPkg) ? readJson(electronPkg).version : desktopPkg.build.electronVersion;
const extensionId = fs.readFileSync(path.join(extDir, 'extension-id.txt'), 'utf-8').trim();

/** Shell scripts may have been edited on Windows: always ship them with LF line endings. */
function copyScript(src, dest) {
  fs.writeFileSync(dest, fs.readFileSync(src, 'utf-8').replace(/\r\n/g, '\n'), { mode: 0o755 });
  fs.chmodSync(dest, 0o755);
}

function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

async function download(url, dest) {
  console.log(`⬇ ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Descarga fallida (${res.status}) de ${url}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Checks `file` against the "<hash>  <name>" line for `name` in a published sums file. */
async function verify(file, sumsUrl, name) {
  const res = await fetch(sumsUrl, { redirect: 'follow' });
  if (!res.ok) throw new Error(`No se pudieron obtener las sumas de ${sumsUrl} (${res.status})`);
  const line = (await res.text())
    .split('\n')
    .map((l) => l.trim().split(/\s+\*?/))
    .find(([, n]) => n === name);
  if (!line) throw new Error(`${name} no aparece en ${sumsUrl}`);
  const actual = sha256(file);
  if (actual !== line[0].toLowerCase()) {
    fs.rmSync(file, { force: true });
    throw new Error(`SHA-256 incorrecto para ${name}: ${actual} (esperado ${line[0]}). Archivo borrado.`);
  }
  console.log(`✔ SHA-256 verificado: ${name}`);
}

async function linuxElectronDist() {
  const local = path.join(rootDir, 'node_modules', 'electron', 'dist');
  if (fs.existsSync(path.join(local, 'electron')) && fs.existsSync(path.join(local, 'chrome-sandbox'))) {
    return local; // npm installed the Linux build already
  }
  const name = `electron-v${electronVersion}-linux-x64`;
  const dir = path.join(cacheDir, name);
  if (!fs.existsSync(path.join(dir, 'electron'))) {
    const zip = path.join(cacheDir, `${name}.zip`);
    if (!fs.existsSync(zip)) {
      const base = `https://github.com/electron/electron/releases/download/v${electronVersion}`;
      await download(`${base}/${name}.zip`, zip);
      await verify(zip, `${base}/SHASUMS256.txt`, `${name}.zip`);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    run('unzip', ['-q', zip, '-d', dir]);
  }
  return dir;
}

async function ensureTools() {
  fs.mkdirSync(toolsDir, { recursive: true });
  const ytdlp = path.join(toolsDir, 'yt-dlp');
  if (!fs.existsSync(ytdlp)) {
    const tmp = path.join(cacheDir, 'yt-dlp_linux');
    await download(YTDLP_URL, tmp);
    await verify(tmp, YTDLP_SUMS, 'yt-dlp_linux');
    fs.renameSync(tmp, ytdlp);
  }
  fs.chmodSync(ytdlp, 0o755);

  const ffmpeg = path.join(toolsDir, 'ffmpeg');
  if (!fs.existsSync(ffmpeg)) {
    const archive = path.join(cacheDir, FFMPEG_NAME);
    await download(FFMPEG_URL, archive);
    await verify(archive, FFMPEG_SUMS, FFMPEG_NAME);
    const unpack = path.join(cacheDir, 'ffmpeg-unpack');
    fs.rmSync(unpack, { recursive: true, force: true });
    fs.mkdirSync(unpack, { recursive: true });
    run('tar', ['-xJf', archive, '-C', unpack, '--wildcards', '*/bin/ffmpeg']);
    const [top] = fs.readdirSync(unpack);
    fs.renameSync(path.join(unpack, top, 'bin', 'ffmpeg'), ffmpeg);
    fs.rmSync(unpack, { recursive: true, force: true });
    fs.rmSync(archive, { force: true });
  }
  fs.chmodSync(ffmpeg, 0o755);
  return { ytdlp, ffmpeg };
}

console.log(`⚡ TurboGet ${version}: creando la distribución para Linux (Electron ${electronVersion})...`);
fs.mkdirSync(cacheDir, { recursive: true });

for (const built of [
  path.join(desktopDir, 'dist', 'main', 'index.mjs'),
  path.join(extDir, 'dist', 'background.js'),
  path.join(rootDir, 'packages', 'native-host', 'dist', 'host.mjs'),
]) {
  if (!fs.existsSync(built)) {
    console.error(`❌ Falta ${path.relative(rootDir, built)}: ejecuta antes "npm run build".`);
    process.exit(1);
  }
}

const electronDist = await linuxElectronDist();
const tools = await ensureTools();

// 1. Electron runtime; the binary becomes turboget-bin and "turboget" is the shell launcher.
fs.rmSync(outDir, { recursive: true, force: true });
fs.cpSync(electronDist, outDir, { recursive: true, verbatimSymlinks: true });
fs.renameSync(path.join(outDir, 'electron'), path.join(outDir, 'turboget-bin'));
fs.rmSync(path.join(outDir, 'resources', 'default_app.asar'), { force: true });
for (const exe of ['turboget-bin', 'chrome-sandbox', 'chrome_crashpad_handler']) {
  if (fs.existsSync(path.join(outDir, exe))) fs.chmodSync(path.join(outDir, exe), 0o755);
}
copyScript(path.join(linuxScripts, 'turboget'), path.join(outDir, 'turboget'));
copyScript(path.join(linuxScripts, 'uninstall.sh'), path.join(outDir, 'uninstall.sh'));
console.log('✔ Electron para Linux copiado (turboget-bin + lanzador turboget)');

// 2. The app itself
const appDir = path.join(outDir, 'resources', 'app');
fs.mkdirSync(appDir, { recursive: true });
fs.cpSync(path.join(desktopDir, 'dist'), path.join(appDir, 'dist'), { recursive: true });
fs.cpSync(path.join(desktopDir, 'assets'), path.join(appDir, 'assets'), { recursive: true });
fs.writeFileSync(
  path.join(appDir, 'package.json'),
  JSON.stringify(
    // Same name as the Windows build, so settings live in ~/.config/turboget.
    { name: 'turboget', version, main: './dist/main/index.mjs', desktopName: 'turboget.desktop' },
    null,
    2
  )
);
console.log('✔ Aplicación TurboGet copiada');

// 3. yt-dlp + ffmpeg
const outTools = path.join(outDir, 'tools');
fs.mkdirSync(outTools, { recursive: true });
for (const [name, src] of [['yt-dlp', tools.ytdlp], ['ffmpeg', tools.ffmpeg]]) {
  fs.copyFileSync(src, path.join(outTools, name));
  fs.chmodSync(path.join(outTools, name), 0o755);
}
console.log('✔ yt-dlp y ffmpeg incluidos');

// 4. Unpacked browser extension (same files as the Windows build)
const outExt = path.join(outDir, 'extension');
fs.mkdirSync(outExt, { recursive: true });
for (const f of ['manifest.json', 'popup.html', 'options.html']) {
  if (fs.existsSync(path.join(extDir, f))) fs.copyFileSync(path.join(extDir, f), path.join(outExt, f));
}
for (const d of ['icons', 'dist']) {
  if (fs.existsSync(path.join(extDir, d))) fs.cpSync(path.join(extDir, d), path.join(outExt, d), { recursive: true });
}
console.log('✔ Extensión del navegador copiada');

// 5. Native messaging host. The manifests need an absolute path, so the installer and the
//    app write them into each browser's config folder (see installer.sh / register.ts).
const outHost = path.join(outDir, 'native-host');
fs.mkdirSync(outHost, { recursive: true });
fs.copyFileSync(path.join(rootDir, 'packages', 'native-host', 'dist', 'host.mjs'), path.join(outHost, 'host.mjs'));
copyScript(path.join(linuxScripts, 'turboget-host.sh'), path.join(outHost, 'turboget-host.sh'));

// 6. Marker the installer/uninstaller use to recognise (and safely replace) an install.
fs.writeFileSync(path.join(outDir, '.turboget-install'), `${version}\n`);
console.log(`✔ Distribución lista en ${path.relative(rootDir, outDir)}`);

// 7. Self-extracting installer: installer.sh + xz-compressed tar of linux-unpacked.
// xz -9 needs ~670 MB of RAM per thread: 2 threads keep it light on a busy machine.
// Set XZ_OPT yourself to change it (e.g. XZ_OPT="-9 -T0").
const xzOpt = process.env.XZ_OPT || '-9 -T2';
console.log(`📦 Comprimiendo (xz ${xzOpt}, puede tardar un par de minutos)...`);
const payload = path.join(cacheDir, 'payload.tar.xz');
run('tar', ['--owner=0', '--group=0', '--numeric-owner', '-cJf', payload, '-C', outDir, '.'], {
  env: { ...process.env, XZ_OPT: xzOpt },
});

const stub = fs
  .readFileSync(path.join(linuxScripts, 'installer.sh'), 'utf-8')
  .replace(/\r\n/g, '\n')
  .replaceAll('@VERSION@', version)
  .replaceAll('@EXTENSION_ID@', extensionId);
if (!stub.endsWith('\n__TURBOGET_PAYLOAD_BELOW__\n')) {
  throw new Error('scripts/linux/installer.sh debe terminar con la línea __TURBOGET_PAYLOAD_BELOW__');
}

fs.mkdirSync(installerDir, { recursive: true });
const runName = `TurboGet_Installer_v${version}_linux_x64.run`;
const runPath = path.join(installerDir, runName);
fs.writeFileSync(runPath, stub, { mode: 0o755 });
await pipeline(fs.createReadStream(payload), fs.createWriteStream(runPath, { flags: 'a' }));
fs.chmodSync(runPath, 0o755);
fs.rmSync(payload, { force: true });
fs.writeFileSync(`${runPath}.sha256`, `${sha256(runPath)}  ${runName}\n`);

const mb = (fs.statSync(runPath).size / 1024 / 1024).toFixed(1);
console.log(`✅ Instalador de Linux creado: release/installer/${runName} (${mb} MB)`);

// 8. Installation guide (PDF, printed by Electron itself) for whoever receives the installer.
const guideName = 'Como_instalar_TurboGet_en_Linux.pdf';
const guidePath = path.join(installerDir, guideName);
const guideHtml = path.join(cacheDir, 'guia-instalacion.html');
const iconB64 = fs.readFileSync(path.join(desktopDir, 'assets', 'icon.png')).toString('base64');
fs.writeFileSync(
  guideHtml,
  fs
    .readFileSync(path.join(linuxScripts, 'guia-instalacion.html'), 'utf-8')
    .replaceAll('@VERSION@', version)
    .replaceAll('@ICON@', `data:image/png;base64,${iconB64}`)
);
const electronEnv = { ...process.env };
delete electronEnv.ELECTRON_RUN_AS_NODE;
run(
  path.join(electronDist, 'electron'),
  ['--no-sandbox', '--ozone-platform=headless', path.join(linuxScripts, 'guide-to-pdf.cjs'), guideHtml, guidePath, version],
  { env: electronEnv }
);
fs.rmSync(guideHtml, { force: true });
console.log(`✔ Guía de instalación: release/installer/${guideName}`);

// 9. One zip with installer + guide, ready to send to someone (stored: the .run is already xz).
const zipName = `TurboGet_v${version}_Linux.zip`;
const zipPath = path.join(installerDir, zipName);
fs.rmSync(zipPath, { force: true });
try {
  run('zip', ['-0', '-j', '-q', zipPath, runPath, guidePath]);
} catch {
  // No zip command: Python's zipfile keeps the .run's executable bit as well.
  run('python3', [
    '-c',
    'import sys, zipfile, os\n' +
      'with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_STORED) as z:\n' +
      '    for f in sys.argv[2:]: z.write(f, os.path.basename(f))',
    zipPath,
    runPath,
    guidePath,
  ]);
}
console.log(`✅ Paquete para compartir: release/installer/${zipName} (instalador + guía)`);
