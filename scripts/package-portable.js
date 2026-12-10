import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const electronDist = path.join(rootDir, 'node_modules', 'electron', 'dist');
const desktopDir = path.join(rootDir, 'apps', 'desktop');
const releaseDir = path.join(rootDir, 'release', 'win-unpacked');
const appDir = path.join(releaseDir, 'resources', 'app');
// The app version lives in apps/desktop/package.json; the updater compares it with GitHub releases.
const appVersion = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf-8')).version;

console.log('⚡ TurboGet Packager: Creating standalone Windows distribution...');

if (!fs.existsSync(electronDist)) {
  console.error('❌ Electron dist directory not found at:', electronDist);
  process.exit(1);
}

// 1. Clean and create release directory
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });

// 2. Copy all electron binaries and resources
console.log('📦 Copying Electron runtime binaries...');
fs.cpSync(electronDist, releaseDir, { recursive: true });

// 3. Rename electron.exe to TurboGet.exe
const origExe = path.join(releaseDir, 'electron.exe');
const targetExe = path.join(releaseDir, 'TurboGet.exe');
if (fs.existsSync(origExe)) {
  fs.renameSync(origExe, targetExe);
  console.log('✔ Renamed executable to TurboGet.exe');
}

// 4. Create resources/app
fs.mkdirSync(appDir, { recursive: true });

// 5. Copy built dist/ into resources/app/dist
console.log('📦 Copying TurboGet desktop bundles...');
fs.cpSync(path.join(desktopDir, 'dist'), path.join(appDir, 'dist'), { recursive: true });

// 6. Copy assets if present
const assetsDir = path.join(desktopDir, 'assets');
if (fs.existsSync(assetsDir)) {
  fs.cpSync(assetsDir, path.join(appDir, 'assets'), { recursive: true });
}

// 7. Write runtime package.json in appDir
const runtimePackage = {
  name: 'turboget',
  version: appVersion,
  main: './dist/main/index.mjs',
};
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(runtimePackage, null, 2), 'utf-8');

// 8. Copy tools (yt-dlp.exe)
console.log('📦 Bundling tools and yt-dlp media engine...');
const rootTools = path.join(rootDir, 'tools');
const toolsDir = path.join(releaseDir, 'tools');
fs.mkdirSync(toolsDir, { recursive: true });
if (fs.existsSync(path.join(rootTools, 'yt-dlp.exe'))) {
  fs.copyFileSync(path.join(rootTools, 'yt-dlp.exe'), path.join(toolsDir, 'yt-dlp.exe'));
  console.log('✔ Copied yt-dlp.exe to tools/yt-dlp.exe');
}

if (fs.existsSync(path.join(rootTools, 'ffmpeg.exe'))) {
  fs.copyFileSync(path.join(rootTools, 'ffmpeg.exe'), path.join(toolsDir, 'ffmpeg.exe'));
  console.log('✔ Copied ffmpeg.exe to tools/ffmpeg.exe');
}

// 9. Copy browser extension (unpacked, ready for Chrome/Edge/Brave/Opera)
console.log('📦 Bundling unpacked Browser Extension...');
const extDir = path.join(rootDir, 'apps', 'extension');
const targetExtDir = path.join(releaseDir, 'extension');
fs.mkdirSync(targetExtDir, { recursive: true });

const extFilesToCopy = ['manifest.json', 'popup.html', 'options.html'];
for (const f of extFilesToCopy) {
  if (fs.existsSync(path.join(extDir, f))) {
    fs.copyFileSync(path.join(extDir, f), path.join(targetExtDir, f));
  }
}
if (fs.existsSync(path.join(extDir, 'icons'))) {
  fs.cpSync(path.join(extDir, 'icons'), path.join(targetExtDir, 'icons'), { recursive: true });
}
if (fs.existsSync(path.join(extDir, 'dist'))) {
  fs.cpSync(path.join(extDir, 'dist'), path.join(targetExtDir, 'dist'), { recursive: true });
}
console.log('✔ Copied unpacked browser extension to release/win-unpacked/extension');

// 10. Native Messaging Host files and helper bat
const nativeHostDir = path.join(releaseDir, 'native-host');
fs.mkdirSync(nativeHostDir, { recursive: true });

// Copy host.mjs to nativeHostDir
const hostDist = path.join(rootDir, 'packages', 'native-host', 'dist');
if (fs.existsSync(path.join(hostDist, 'host.mjs'))) {
  fs.copyFileSync(path.join(hostDist, 'host.mjs'), path.join(nativeHostDir, 'host.mjs'));
}

// Create turboget-host.cmd launcher
const hostCmd = [
  '@echo off',
  'set ELECTRON_RUN_AS_NODE=1',
  '"%~dp0..\\TurboGet.exe" "%~dp0host.mjs" %*',
  '',
].join('\r\n');
fs.writeFileSync(path.join(nativeHostDir, 'turboget-host.cmd'), hostCmd, 'utf-8');

const extensionId = fs.readFileSync(path.join(extDir, 'extension-id.txt'), 'utf-8').trim();
const allowedOrigins = [`chrome-extension://${extensionId}/`];

const manifestJson = {
  name: 'com.turboget.downloader',
  description: 'TurboGet High-Performance Download Manager Native Host',
  path: 'turboget-host.cmd', // relative to this manifest, so it survives installation elsewhere
  type: 'stdio',
  allowed_origins: allowedOrigins,
};
fs.writeFileSync(path.join(nativeHostDir, 'com.turboget.downloader.json'), JSON.stringify(manifestJson, null, 2), 'utf-8');

// Write 1-click helper script in releaseDir to register browser extension host
const registerBat = `@echo off
echo ====================================================
echo  TurboGet - Registro de Integracion con Navegadores
echo ====================================================
echo Registrando TurboGet Native Host en el registro de Windows...
reg add "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.turboget.downloader" /ve /t REG_SZ /d "%~dp0native-host\\com.turboget.downloader.json" /f >nul
reg add "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.turboget.downloader" /ve /t REG_SZ /d "%~dp0native-host\\com.turboget.downloader.json" /f >nul
reg add "HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\com.turboget.downloader" /ve /t REG_SZ /d "%~dp0native-host\\com.turboget.downloader.json" /f >nul
reg add "HKCU\\Software\\Opera Software\\Opera Stable\\NativeMessagingHosts\\com.turboget.downloader" /ve /t REG_SZ /d "%~dp0native-host\\com.turboget.downloader.json" /f >nul
echo.
echo [OK] Extension registrada exitosamente para Chrome, Edge, Brave y Opera!
echo Para activarla:
echo 1. Abre chrome://extensions o edge://extensions en tu navegador
echo 2. Activa "Modo de desarrollador" en la esquina superior derecha
echo 3. Clic en "Cargar descomprimida" y selecciona la carpeta "%~dp0extension"
echo.
pause
`;
fs.writeFileSync(path.join(releaseDir, 'Registrar_Extension.bat'), registerBat, 'utf-8');

// 11. Brand the executable (icon, name, version) with rcedit
try {
  const cacheRoot = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign');
  const rcedit = fs.existsSync(cacheRoot)
    ? fs.readdirSync(cacheRoot).map((d) => path.join(cacheRoot, d, 'rcedit-x64.exe')).find((p) => fs.existsSync(p))
    : undefined;
  if (rcedit) {
    execFileSync(rcedit, [
      targetExe,
      '--set-icon', path.join(desktopDir, 'assets', 'icon.ico'),
      '--set-version-string', 'ProductName', 'TurboGet',
      '--set-version-string', 'FileDescription', 'TurboGet Download Manager',
      '--set-version-string', 'CompanyName', 'TurboGet',
      '--set-file-version', appVersion,
      '--set-product-version', appVersion,
    ]);
    console.log('✔ Executable icon and metadata applied');
  } else {
    console.warn('⚠ rcedit not found, TurboGet.exe keeps the default icon');
  }
} catch (e) {
  console.warn('⚠ Could not brand executable:', e.message);
}

console.log('✅ TurboGet Standalone Windows distribution created successfully!');
console.log(`📁 Executable Location: ${targetExe}`);

