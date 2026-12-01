import { EventEmitter } from 'node:events';
import { spawn, exec, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';
import { getProxy } from './net-support.ts';

const execAsync = promisify(exec);

/** Bundled tools are tools/yt-dlp.exe + ffmpeg.exe on Windows, tools/yt-dlp + ffmpeg elsewhere. */
const EXE_SUFFIX = process.platform === 'win32' ? '.exe' : '';

/**
 * yt-dlp needs a JavaScript runtime for YouTube. Inside the app we hand it our own
 * executable in Node mode (ELECTRON_RUN_AS_NODE), so users do not need Node.js installed.
 */
const runningInElectron = Boolean(process.versions.electron);

function jsRuntimeArgs(): string[] {
  return runningInElectron ? ['--js-runtimes', `node:${process.execPath}`] : ['--js-runtimes', 'node'];
}

function jsRuntimeEnv(): NodeJS.ProcessEnv {
  return runningInElectron ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env;
}

function runFfmpeg(ffmpeg: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(ffmpeg, args, { windowsHide: true });
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf-8')));
    child.on('close', (code) => resolve({ code: code ?? 1, stderr }));
    child.on('error', () => resolve({ code: 1, stderr }));
  });
}

/**
 * Windows' built-in player cannot play Opus/Vorbis audio inside MP4 ("no audio").
 * If a site only offered those, re-encode just the audio track to AAC (video is copied).
 */
export async function ensurePlayableAudio(file: string, ffmpeg: string | null): Promise<void> {
  if (!ffmpeg || !/\.(mp4|m4v|mov)$/i.test(file) || !fs.existsSync(file)) return;
  const probe = await runFfmpeg(ffmpeg, ['-hide_banner', '-i', file]);
  const codec = probe.stderr.match(/Audio:\s*([a-z0-9_]+)/i)?.[1]?.toLowerCase();
  if (!codec || ['aac', 'mp3', 'ac3', 'eac3', 'alac'].includes(codec)) return;

  const tmp = file.replace(/(\.[^.]+)$/, '.aac-fix$1');
  const res = await runFfmpeg(ffmpeg, [
    '-hide_banner', '-y', '-i', file, '-map', '0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', tmp,
  ]);
  if (res.code === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
    fs.renameSync(tmp, file);
  } else {
    fs.rmSync(tmp, { force: true });
  }
}

function ytDlpProxyArgs(): string[] {
  const p = getProxy();
  if (!p) return [];
  const cred = p.username ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password ?? '')}@` : '';
  return ['--proxy', `http://${cred}${p.host}:${p.port}`];
}

export interface YtDlpOptions {
  id: string;
  url: string;
  outputDirectory: string;
  filenameTemplate?: string;
  format?: string;
  speedLimitBps?: number;
  headers?: Record<string, string>;
}

export interface YtDlpProgressPayload {
  id: string;
  percent: number;
  totalBytes: number;
  downloadedBytes: number;
  speedBps: number;
  etaSeconds: number;
  totalStr: string;
  speedStr: string;
  etaStr: string;
}

export interface MediaVideoInfo {
  title: string;
  thumbnail?: string;
  duration?: number;
  durationStr?: string;
  filesizeApprox?: number;
  ext?: string;
}

export interface PlaylistEntry {
  id: string;
  url: string;
  title: string;
  duration?: number;
}

export interface PlaylistInfo {
  title: string;
  entries: PlaylistEntry[];
}

/** True for links that point at a whole list (YouTube playlists, "watch?v=..&list=.."). */
export function isPlaylistUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) {
      const list = u.searchParams.get('list');
      // RD.../ UL... "mixes" are endless auto-generated lists, not real playlists.
      return Boolean(list) && !/^(RD|UL|LL)/.test(list!);
    }
    if (/(^|\.)soundcloud\.com$/.test(host)) return u.pathname.includes('/sets/');
    return false;
  } catch {
    return false;
  }
}

/** yt-dlp leaves "name.f137.mp4" / "name.f251.webm" behind when it could not merge the parts. */
function isUnmergedPart(file: string): boolean {
  return /\.f\d+(-\d+)?\.[a-z0-9]+$/i.test(file);
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export class YtDlpAdapter extends EventEmitter {
  public readonly id: string;
  public readonly url: string;
  public readonly outputDirectory: string;
  public readonly filenameTemplate: string;
  public readonly format: string;
  public readonly speedLimitBps: number;
  public readonly headers?: Record<string, string>;

  private child: ChildProcess | null = null;
  private isCanceled = false;

  constructor(options: YtDlpOptions) {
    super();
    this.id = options.id;
    this.url = options.url;
    this.outputDirectory = options.outputDirectory;
    this.filenameTemplate = options.filenameTemplate ?? '%(title)s.%(ext)s';
    this.format = options.format ?? 'best';
    this.speedLimitBps = options.speedLimitBps ?? 0;
    this.headers = options.headers;
  }

  /**
   * Discovers the yt-dlp executable path across bundled and system locations.
   */
  public static getExecutablePath(): string {
    return YtDlpAdapter.findTool(`yt-dlp${EXE_SUFFIX}`) ?? 'yt-dlp';
  }

  /**
   * Finds a bundled tool. The copy shipped next to TurboGet.exe always wins, so a different
   * build installed elsewhere on the PC (e.g. another app's ffmpeg) is never picked by accident.
   */
  private static findTool(name: string): string | null {
    const execDir = path.dirname(process.execPath);
    const resourcesDir = (process as any).resourcesPath || path.join(execDir, 'resources');
    // Development: <repo>/tools holds the Windows tools, <repo>/tools/linux the Linux ones
    // (downloaded by scripts/package-linux.mjs).
    const inToolsDir = (dir: string) =>
      process.platform === 'win32' ? [path.join(dir, name)] : [path.join(dir, name), path.join(dir, process.platform, name)];
    let repoTools: string[] = [];
    try {
      // relative to this source file or the bundled main script
      const here = path.dirname(fileURLToPath(import.meta.url));
      repoTools = [path.join(here, '..', '..', '..', 'tools'), path.join(here, '..', '..', '..', '..', 'tools')].flatMap(inToolsDir);
    } catch {
      // import.meta unavailable
    }

    const candidates = [
      path.join(execDir, 'tools', name),
      path.join(resourcesDir, 'tools', name),
      ...repoTools,
      ...inToolsDir(path.join(process.cwd(), 'tools')),
      path.join(os.homedir(), '.turboget', 'tools', name),
    ];
    return candidates.find((c) => c && fs.existsSync(c)) || null;
  }

  /**
   * Discovers ffmpeg executable path if bundled or installed.
   */
  public static getFfmpegPath(): string | null {
    return YtDlpAdapter.findTool(`ffmpeg${EXE_SUFFIX}`);
  }

  /**
   * Checks if yt-dlp executable is present in bundled tools or system PATH.
   */
  public static async isAvailable(): Promise<boolean> {
    const exe = YtDlpAdapter.getExecutablePath();
    if (exe !== 'yt-dlp' && fs.existsSync(exe)) {
      return true;
    }
    try {
      await execAsync(`"${exe}" --version`);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Retrieves video title, thumbnail, duration and metadata using yt-dlp JSON dump.
   */
  public static async getVideoInfo(url: string): Promise<MediaVideoInfo | null> {
    const exe = YtDlpAdapter.getExecutablePath();
    const isAvail = await YtDlpAdapter.isAvailable();
    if (!isAvail) return null;

    return new Promise<MediaVideoInfo | null>((resolve) => {
      const args = [
        ...jsRuntimeArgs(),
        '--dump-json',
        '--no-playlist',
        '--no-warnings',
        '--ignore-no-formats-error',
        ...ytDlpProxyArgs(),
        url,
      ];

      const child = spawn(exe, args, { windowsHide: true, env: jsRuntimeEnv() });
      let output = '';

      child.stdout?.on('data', (d: Buffer) => {
        output += d.toString('utf-8');
      });

      child.on('close', (code) => {
        if (code === 0 && output.trim()) {
          try {
            const data = JSON.parse(output.trim());
            resolve({
              title: data.fulltitle || data.title || 'Video',
              thumbnail: data.thumbnail,
              duration: data.duration,
              durationStr: data.duration_string,
              filesizeApprox: data.filesize_approx || data.filesize,
              ext: data.ext || 'mp4',
            });
            return;
          } catch {}
        }
        resolve(null);
      });

      child.on('error', () => resolve(null));
    });
  }

  /**
   * Lists the videos of a playlist without downloading anything (fast: no per-video requests).
   */
  public static async getPlaylistInfo(url: string): Promise<PlaylistInfo | null> {
    if (!(await YtDlpAdapter.isAvailable())) return null;
    const exe = YtDlpAdapter.getExecutablePath();

    return new Promise<PlaylistInfo | null>((resolve) => {
      const args = [
        ...jsRuntimeArgs(),
        '--flat-playlist',
        '--yes-playlist',
        '--dump-single-json',
        '--no-warnings',
        ...ytDlpProxyArgs(),
        url,
      ];
      const child = spawn(exe, args, { windowsHide: true, env: jsRuntimeEnv() });
      let output = '';
      child.stdout?.on('data', (d: Buffer) => (output += d.toString('utf-8')));
      const timer = setTimeout(() => child.kill(), 60_000);
      child.on('close', () => {
        clearTimeout(timer);
        try {
          const data = JSON.parse(output.trim());
          const entries: PlaylistEntry[] = (data.entries ?? [])
            .filter((e: any) => e && (e.url || e.id))
            .map((e: any) => ({
              id: String(e.id ?? e.url),
              url: e.url && /^https?:/i.test(e.url) ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
              title: e.title || e.id || 'Vídeo',
              duration: typeof e.duration === 'number' ? e.duration : undefined,
            }));
          resolve(entries.length ? { title: data.title || 'Playlist', entries } : null);
        } catch {
          resolve(null);
        }
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve(null);
      });
    });
  }

  /**
   * Updates the bundled yt-dlp in place ("yt-dlp -U"). Sites like YouTube change every few
   * weeks and an old yt-dlp then fails with "Requested format is not available".
   * Resolves with the version that is installed afterwards, or null if it could not run.
   */
  public static async selfUpdate(): Promise<{ updated: boolean; version: string } | null> {
    const exe = YtDlpAdapter.getExecutablePath();
    if (exe === 'yt-dlp' || !fs.existsSync(exe)) return null; // only our own copy, never a system one
    return new Promise((resolve) => {
      const child = spawn(exe, ['-U', ...ytDlpProxyArgs()], { windowsHide: true });
      let out = '';
      child.stdout?.on('data', (d: Buffer) => (out += d.toString('utf-8')));
      child.stderr?.on('data', (d: Buffer) => (out += d.toString('utf-8')));
      const timer = setTimeout(() => child.kill(), 180_000);
      child.on('close', (code) => {
        clearTimeout(timer);
        // "Updated yt-dlp to stable@2026.11.23 from yt-dlp/yt-dlp"
        // "yt-dlp is up to date (stable@2026.11.23 from yt-dlp/yt-dlp)"
        const version = out.match(/Updated yt-dlp to\s+(?:\S+@)?(\d{4}\.\d{2}\.\d{2}[\w.]*)/i)?.[1]
          ?? out.match(/is up to date \((?:\S+@)?(\d{4}\.\d{2}\.\d{2}[\w.]*)/i)?.[1]
          ?? out.match(/Latest version:\s+(?:\S+@)?(\d{4}\.\d{2}\.\d{2}[\w.]*)/i)?.[1]
          ?? '';
        if (code !== 0 && !version) resolve(null);
        else resolve({ updated: /Updated yt-dlp to/i.test(out), version });
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve(null);
      });
    });
  }

  /**
   * Helper to parse size strings like "11.28MiB", "500KiB", "1.2GiB" to bytes.
   */
  private static parseSizeToBytes(str: string): number {
    const match = str.match(/([\d.]+)\s*([KMGTP]?i?B)/i);
    if (!match) return 0;
    const val = parseFloat(match[1]);
    const unit = match[2].toUpperCase();
    if (unit.startsWith('K')) return Math.round(val * 1024);
    if (unit.startsWith('M')) return Math.round(val * 1024 * 1024);
    if (unit.startsWith('G')) return Math.round(val * 1024 * 1024 * 1024);
    if (unit.startsWith('T')) return Math.round(val * 1024 * 1024 * 1024 * 1024);
    return Math.round(val);
  }

  /**
   * Launches yt-dlp and streams real-time stdout progress.
   */
  public async download(): Promise<string> {
    const isAvail = await YtDlpAdapter.isAvailable();
    if (!isAvail) {
      throw new Error(
        `yt-dlp no se encuentra instalado en el sistema. Asegúrate de que tools/yt-dlp${EXE_SUFFIX} esté presente.`
      );
    }

    const hasBrowserHeaders = Object.keys(this.headers ?? {}).some((k) => /^(cookie|origin|sec-fetch-)/i.test(k));
    try {
      return await this.runOnce(true);
    } catch (err) {
      // Browser cookies make YouTube & co. switch to a logged-in mode that often hides formats
      // ("Requested format is not available"). Try once more the way a fresh client would.
      if (this.isCanceled || !hasBrowserHeaders) throw err;
      return await this.runOnce(false);
    }
  }

  private async runOnce(useBrowserHeaders: boolean): Promise<string> {
    const exePath = YtDlpAdapter.getExecutablePath();
    const ffmpegPath = YtDlpAdapter.getFfmpegPath();

    let template = this.filenameTemplate;
    if (!template.includes('%(')) {
      // A literal file name: escape "%" (yt-dlp template syntax) and let yt-dlp pick the real extension.
      const ext = path.extname(template);
      const base = /^\.(mp4|mkv|webm|mp3|m4a|mov)$/i.test(ext) ? path.basename(template, ext) : template;
      template = `${base.replace(/%/g, '%%')}.%(ext)s`;
    }

    const outputPath = path.join(this.outputDirectory, template);
    const args: string[] = [
      '--newline',
      '--no-colors',
      '--no-playlist',
      '--no-check-certificates',
      '--concurrent-fragments', '8',
      '--hls-use-mpegts',
      '--socket-timeout', '30',
      ...jsRuntimeArgs(),
      '--output', outputPath,
      ...ytDlpProxyArgs(),
    ];

    // Build effective headers for streaming anti-hotlinking
    const effectiveHeaders: Record<string, string> = {};
    if (useBrowserHeaders) {
      Object.assign(effectiveHeaders, this.headers || {});
      try {
        const parsedUrl = new URL(this.url);
        if (!effectiveHeaders['Origin'] && !effectiveHeaders['origin']) {
          effectiveHeaders['Origin'] = parsedUrl.origin;
        }
        if (!effectiveHeaders['Referer'] && !effectiveHeaders['referer']) {
          effectiveHeaders['Referer'] = this.url;
        }
        if (!effectiveHeaders['Sec-Fetch-Site'] && !effectiveHeaders['sec-fetch-site']) {
          effectiveHeaders['Sec-Fetch-Site'] = 'same-origin';
        }
        if (!effectiveHeaders['Sec-Fetch-Mode'] && !effectiveHeaders['sec-fetch-mode']) {
          effectiveHeaders['Sec-Fetch-Mode'] = 'cors';
        }
      } catch {}
    }
    if (!Object.keys(effectiveHeaders).some((k) => k.toLowerCase() === 'user-agent')) {
      effectiveHeaders['User-Agent'] = DEFAULT_UA;
    }

    const refererVal = effectiveHeaders['Referer'] || effectiveHeaders['referer'];
    if (refererVal) {
      args.push('--referer', refererVal);
    }

    for (const [key, val] of Object.entries(effectiveHeaders)) {
      if (val && key.toLowerCase() !== 'referer') {
        args.push('--add-header', `${key}:${val}`);
      }
    }

    if (this.format === 'audio' || this.format === 'mp3') {
      args.push('--format', 'bestaudio/best');
      if (ffmpegPath) {
        args.push('--ffmpeg-location', ffmpegPath);
        args.push('--extract-audio');
        args.push('--audio-format', 'mp3');
      }
    } else {
      // Prefer H.264 video + AAC audio in MP4: the only combination every
      // Windows player (and phones/TVs) can play. VP9/AV1/Opus are a fallback.
      const height = { '1080p': 1080, '720p': 720, '480p': 480, '360p': 360 }[this.format];
      const h = height ? `[height<=${height}]` : '';
      const sort = [height ? `res:${height}` : '', 'vcodec:h264', 'acodec:aac', 'ext:mp4:m4a']
        .filter(Boolean)
        .join(',');

      if (ffmpegPath) {
        args.push('--ffmpeg-location', ffmpegPath);
        args.push('--format', `bv*${h}+ba/b${h}/bv*+ba/b`);
        args.push('--format-sort', sort);
        args.push('--merge-output-format', 'mp4');
      } else {
        // Without ffmpeg only single-file formats work (they already carry AAC audio).
        args.push('--format', `b${h}[ext=mp4]/b[ext=mp4]/b${h}/b`);
        args.push('--format-sort', sort);
      }
    }

    // Ask yt-dlp for the real final path (after merging/conversion) instead of guessing from logs.
    const pathFile = path.join(os.tmpdir(), `turboget-ytdlp-${this.id}-${Date.now()}.txt`);
    args.push('--print-to-file', 'after_move:filepath', pathFile);

    if (this.speedLimitBps > 0) {
      const limitKib = Math.max(1, Math.round(this.speedLimitBps / 1024));
      args.push('--rate-limit', `${limitKib}K`);
    }

    args.push(this.url);

    return new Promise<string>((resolve, reject) => {
      this.child = spawn(exePath, args, {
        windowsHide: true,
        env: jsRuntimeEnv(),
      });

      let finalFilePath = '';
      let lastReportedTotal = 0;
      let completedPartsBytes = 0;
      let lastError = '';

      this.child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8');
        const lines = text.split('\n');

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          // Parse destination filename: [download] Destination: ...
          const destMatch = trimmed.match(/\[download\] Destination: (.+)/i);
          if (destMatch) {
            finalFilePath = destMatch[1].trim();
            // A new part (e.g. audio after video) starts: keep the bar cumulative instead of resetting to 0%.
            completedPartsBytes += lastReportedTotal;
            lastReportedTotal = 0;
          }

          // Parse already downloaded: [download] ... has already been downloaded
          const alreadyMatch = trimmed.match(/\[download\] (.+) has already been downloaded/i);
          if (alreadyMatch) {
            finalFilePath = alreadyMatch[1].trim();
          }

          // Merged / converted output: [Merger] Merging formats into "X.mp4"
          const mergeMatch = trimmed.match(/\[(?:Merger|VideoRemuxer|VideoConvertor)\].*?into "(.+)"/i);
          if (mergeMatch) {
            finalFilePath = mergeMatch[1].trim();
          }
          const extractMatch = trimmed.match(/\[ExtractAudio\] Destination: (.+)/i);
          if (extractMatch) {
            finalFilePath = extractMatch[1].trim();
          }

          // Parse progress: [download]  45.2% of ~120.50MiB at 4.25MiB/s ETA 00:15
          const progressMatch = trimmed.match(/\[download\]\s+([\d.]+)%\s+of\s+~?([^\s]+)\s+at\s+([^\s]+)\s+ETA\s+([^\s]+)/i);
          if (progressMatch) {
            const percent = parseFloat(progressMatch[1]);
            const totalStr = progressMatch[2];
            const speedStr = progressMatch[3];
            const etaStr = progressMatch[4];

            const totalBytes = YtDlpAdapter.parseSizeToBytes(totalStr) || lastReportedTotal;
            if (totalBytes > 0) lastReportedTotal = totalBytes;
            const downloadedBytes = Math.round((percent / 100) * totalBytes);
            const speedBps = YtDlpAdapter.parseSizeToBytes(speedStr);

            // Parse ETA "MM:SS" or "HH:MM:SS" into seconds
            let etaSeconds = 0;
            const etaParts = etaStr.split(':').map((p) => parseInt(p, 10));
            if (etaParts.length === 2 && !isNaN(etaParts[0]) && !isNaN(etaParts[1])) {
              etaSeconds = etaParts[0] * 60 + etaParts[1];
            } else if (etaParts.length === 3 && !isNaN(etaParts[0]) && !isNaN(etaParts[1]) && !isNaN(etaParts[2])) {
              etaSeconds = etaParts[0] * 3600 + etaParts[1] * 60 + etaParts[2];
            }

            const payload: YtDlpProgressPayload = {
              id: this.id,
              percent,
              totalBytes: completedPartsBytes + totalBytes,
              downloadedBytes: completedPartsBytes + downloadedBytes,
              speedBps,
              etaSeconds,
              totalStr,
              speedStr,
              etaStr,
            };

            this.emit('progress', payload);
          }
        }
      });

      this.child.stderr?.on('data', (chunk: Buffer) => {
        const errText = chunk.toString('utf-8');
        const errLine = errText.split(/\r?\n/).find((l) => l.startsWith('ERROR:'));
        if (errLine) lastError = errLine.replace(/^ERROR:\s*/, '').slice(0, 300);
        if (errText.toLowerCase().includes('drm')) {
          this.emit('error', new Error('Este video cuenta con protección DRM y no puede ser descargado por política de seguridad.'));
        }
      });

      this.child.on('close', (code) => {
        if (this.isCanceled) {
          reject(new Error('Descarga cancelada'));
          return;
        }

        let printed = '';
        try {
          printed = fs.readFileSync(pathFile, 'utf-8').trim().split(/\r?\n/).pop() ?? '';
          fs.unlinkSync(pathFile);
        } catch {
          // yt-dlp did not reach the "after_move" stage
        }

        if (code === 0) {
          const finalPath = printed && fs.existsSync(printed) ? printed : finalFilePath || outputPath;
          if (isUnmergedPart(finalPath)) {
            // Only one half (e.g. just the audio "f251.webm") ended up on disk: that is not the video
            // the user asked for, so report it instead of marking a broken file as completed.
            reject(new Error('yt-dlp no pudo unir el vídeo y el audio (falta una de las partes o ffmpeg). Vuelve a intentarlo.'));
            return;
          }
          ensurePlayableAudio(finalPath, ffmpegPath)
            .then(() => resolve(finalPath))
            .catch(() => resolve(finalPath));
        } else {
          const reason = lastError ? `: ${lastError}` : '';
          reject(new Error(`yt-dlp falló (código ${code})${reason}`));
        }
      });

      this.child.on('error', (err) => {
        reject(err);
      });
    });
  }

  public cancel(): void {
    this.isCanceled = true;
    if (this.child) {
      try {
        this.child.kill();
      } catch {}
    }
  }
}

