import { EventEmitter } from 'node:events';
import * as path from 'node:path';
import * as fs from 'node:fs';
import type {
  DownloadItem,
  DownloadStatus,
  HashAlgorithm,
} from '@turboget/shared';
import { HttpClient, HttpStatusError } from './http-client.ts';
import type { HttpProbeResult } from './http-client.ts';
import { DiskWriter } from './disk-writer.ts';
import type { SegmentState } from './disk-writer.ts';
import { DynamicSegmenter } from './segmenter.ts';
import { RateLimiter } from './rate-limiter.ts';
import { FileHasher } from './hasher.ts';
import { YtDlpAdapter } from './ytdlp-adapter.ts';
import { ftpProbe, ftpOpenStream } from './ftp-client.ts';
import type { HostConnectionLimiter } from './host-limiter.ts';
import { SegmentWorkerPool } from './segment-workers.ts';
import type { WatchdogOptions } from './connection-watchdog.ts';
import { isMediaPlatformUrl } from './media-hosts.ts';
import { nextFreePath } from './fs-utils.ts';

/** State coming back from the persistent store when the app restarts. */
export interface RestoredTaskState {
  status: DownloadStatus;
  totalBytes: number;
  downloadedBytes: number;
  filename: string;
  savePath: string;
  etag?: string;
  lastModified?: string;
  mimeType?: string;
  createdAt: number;
  completedAt?: number;
  lastTryAt?: number;
  errorMessage?: string;
  isStreaming?: boolean;
}

export interface DownloadTaskOptions {
  id: string;
  url: string;
  mirrors?: string[];
  saveDirectory: string;
  filename?: string;
  tempDirectory: string;
  connectionsLimit?: number;
  speedLimitBps?: number;
  globalRateLimiter?: RateLimiter;
  /** Shared cap on connections per server, across all downloads. */
  hostLimiter?: HostConnectionLimiter;
  /** Thresholds for reopening stuck/slow connections (tests use short ones). */
  watchdog?: WatchdogOptions;
  /** Saved login for the download's site, asked on every connection so it is never stored with the download. */
  authProvider?: (url: string) => { username: string; password: string; type?: 'basic' | 'digest' | 'ntlm' } | undefined;
  headers?: Record<string, string>;
  format?: string;
  auth?: {
    username: string;
    password: string;
    type?: 'basic' | 'digest' | 'ntlm';
  };
  hashExpected?: string;
  hashAlgorithm?: HashAlgorithm;
  onDuplicate?: 'rename' | 'overwrite' | 'skip';
  maxRetries?: number;
  description?: string;
  categoryId?: string;
  initialStatus?: DownloadStatus;
  restored?: RestoredTaskState;
}

export class DownloadTask extends EventEmitter {
  public readonly options: DownloadTaskOptions;
  public readonly id: string;
  public url: string;
  public mirrors: string[];
  public filename: string;
  public savePath: string;
  public tempPath: string;
  public totalBytes = 0;
  public downloadedBytes = 0;
  public status: DownloadStatus = 'queued';
  public connectionsLimit: number;
  public speedLimitBps: number;
  public speedBps = 0;
  public etaSeconds = 0;
  public etag?: string;
  public lastModified?: string;
  public mimeType?: string;
  public errorMessage?: string;
  public retryCount = 0;
  public description?: string;
  public categoryId?: string;
  public createdAt = Date.now();
  public completedAt?: number;
  public lastTryAt?: number;
  public hashVerified?: boolean;
  public isStreaming = false;

  private segmenter: DynamicSegmenter | null = null;
  private diskWriter: DiskWriter | null = null;
  private taskRateLimiter: RateLimiter;
  private globalRateLimiter?: RateLimiter;
  private hostLimiter?: HostConnectionLimiter;
  private abortController: AbortController | null = null;
  /** Connections of the running multi-connection download (null otherwise). */
  private workerPool: SegmentWorkerPool | null = null;
  private lastTick = 0;
  private headers: Record<string, string>;
  private auth?: DownloadTaskOptions['auth'];
  private onDuplicate: 'rename' | 'overwrite' | 'skip';
  private maxRetries: number;
  private speedSamples: Array<{ time: number; bytes: number }> = [];
  private progressTimer: NodeJS.Timeout | null = null;
  private lastStateSave = 0;
  private isShuttingDown = false;
  private ytDlpInstance: YtDlpAdapter | null = null;
  private runPromise: Promise<void> | null = null;
  /** Connections of a paused/canceled run still closing; a new run waits for it. Never rejects. */
  private stopping: Promise<void> | null = null;
  /** Downloaded data is being moved into place: too late to pause. */
  private finishing = false;
  private fatalError: Error | null = null;
  private nameResolved = false;
  /** URLs that already failed for good in this run, so mirrors are tried once each. */
  private triedUrls = new Set<string>();

  constructor(options: DownloadTaskOptions) {
    super();
    this.options = options;
    this.id = options.id;
    this.url = options.url;
    this.mirrors = options.mirrors ?? [];
    this.filename = options.filename ?? 'download.bin';
    this.savePath = path.join(options.saveDirectory, this.filename);
    this.tempPath = path.join(options.tempDirectory, `${this.id}.tgpart`);
    this.connectionsLimit = Math.min(Math.max(1, options.connectionsLimit ?? 8), 32);
    this.speedLimitBps = options.speedLimitBps ?? 0;
    this.taskRateLimiter = new RateLimiter(this.speedLimitBps);
    this.globalRateLimiter = options.globalRateLimiter;
    this.hostLimiter = options.hostLimiter;
    this.headers = options.headers ?? {};
    this.auth = options.auth;
    this.onDuplicate = options.onDuplicate ?? 'rename';
    this.maxRetries = options.maxRetries ?? 5;
    this.description = options.description;
    this.categoryId = options.categoryId;
    this.status = options.initialStatus ?? 'queued';

    const r = options.restored;
    if (r) {
      this.status = r.status === 'completed' ? 'completed' : r.status === 'error' ? 'error' : 'paused';
      this.totalBytes = r.totalBytes;
      this.downloadedBytes = r.downloadedBytes;
      this.filename = r.filename;
      this.savePath = r.savePath;
      this.etag = r.etag;
      this.lastModified = r.lastModified;
      this.mimeType = r.mimeType;
      this.createdAt = r.createdAt;
      this.completedAt = r.completedAt;
      this.lastTryAt = r.lastTryAt;
      this.errorMessage = r.errorMessage;
      this.isStreaming = r.isStreaming ?? false;
      this.nameResolved = true;
    }
  }

  /**
   * Identifies whether the given URL belongs to a media streaming platform (YouTube, TikTok, Vimeo, etc.)
   */
  public static isMediaPlatformUrl(url: string): boolean {
    return isMediaPlatformUrl(url);
  }

  /** Picks a free "name (n).ext" path when the target already exists. */
  private resolveDuplicateFilename(targetPath: string): string {
    if (this.onDuplicate === 'overwrite') return targetPath;
    const free = nextFreePath(targetPath);
    this.filename = path.basename(free);
    return free;
  }

  /** Refreshes the download URL for expired dynamic/authenticated links. */
  refreshUrl(newUrl: string, newHeaders?: Record<string, string>): void {
    this.url = newUrl;
    if (newHeaders) {
      this.headers = { ...this.headers, ...newHeaders };
    }
    this.emit('url_refreshed', { url: this.url });
  }

  /** Sets a new per-task speed limit in bytes per second (0 = unlimited). */
  setSpeedLimit(bps: number): void {
    this.speedLimitBps = bps;
    this.taskRateLimiter.setLimit(bps);
  }

  setConnections(n: number): void {
    this.connectionsLimit = Math.min(Math.max(1, n), 32);
  }

  /** Moves the destination (only meaningful before completion). */
  setDestination(directory: string, filename?: string): void {
    this.options.saveDirectory = directory;
    if (filename) this.filename = filename;
    this.savePath = path.join(directory, this.filename);
    this.nameResolved = true;
  }

  /** Starts or resumes the download. Resolves when it finishes, fails or is stopped. */
  async start(): Promise<void> {
    if (this.status === 'downloading' || this.status === 'completed') return;
    this.status = 'downloading';
    this.errorMessage = undefined;
    this.retryCount = 0;
    this.lastTryAt = Date.now();
    this.emit('status_changed', this.status);

    // The previous run's connections must be gone before new ones write to the file.
    if (this.stopping) await this.stopping;
    if (this.status !== 'downloading') return; // paused or canceled while waiting
    this.stopping = null;
    this.fatalError = null;
    this.triedUrls = new Set();
    this.finishing = false;
    this.isShuttingDown = false;
    this.abortController = new AbortController();

    const run = (async () => {
      try {
        await this.executeWithRetry();
      } catch (err: unknown) {
        if (this.status === 'downloading') {
          this.status = 'error';
          this.speedBps = 0;
          this.errorMessage = (err as Error).message;
          await this.persistAndRelease();
          this.emit('error', err);
          this.emit('status_changed', this.status);
        }
      } finally {
        this.stopProgressTracking();
      }
    })();
    this.runPromise = run;
    await run;
  }

  /** Pauses gracefully, preserving segment positions for resume. */
  async pause(): Promise<void> {
    if (this.status !== 'downloading' || this.finishing) return;
    this.isShuttingDown = true;
    this.status = 'paused';
    this.speedBps = 0;
    this.etaSeconds = 0;
    this.abortController?.abort();
    this.ytDlpInstance?.cancel();
    this.stopProgressTracking();
    // Report it now: a connection stuck in a slow write must not leave the buttons frozen.
    this.emit('status_changed', this.status);

    // Workers finish before the file is closed, so no chunk is written to a closed file.
    this.afterStop(() => this.persistAndRelease());
    await this.waitStopped();
  }

  /** Cancels the download and cleans up temporary files. */
  async cancel(deleteTemp = true): Promise<void> {
    this.isShuttingDown = true;
    this.status = 'canceled';
    this.abortController?.abort();
    this.ytDlpInstance?.cancel();
    this.stopProgressTracking();
    this.emit('status_changed', this.status);

    this.afterStop(async () => {
      if (this.diskWriter) {
        await this.diskWriter.close();
        this.diskWriter = null;
      }
      if (deleteTemp) {
        await fs.promises.unlink(this.tempPath).catch(() => {});
        await fs.promises.unlink(`${this.tempPath}.meta`).catch(() => {});
      }
    });
    await this.waitStopped();
  }

  /** Runs cleanup once the current run (and any earlier cleanup) has settled. */
  private afterStop(cleanup: () => Promise<void>): void {
    const previous = this.stopping;
    const run = this.runPromise;
    this.stopping = (async () => {
      await previous;
      await run?.catch(() => {});
      await cleanup();
    })().catch(() => {});
  }

  /** Waits for the cleanup, but never longer than a few seconds: callers (UI, quit) move on. */
  private async waitStopped(maxMs = 5000): Promise<void> {
    if (!this.stopping) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.stopping,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, maxMs);
      }),
    ]);
    clearTimeout(timer);
  }

  /** Puts a stopped task back in the waiting line. */
  markQueued(): void {
    if (this.status === 'downloading' || this.status === 'completed') return;
    this.status = 'queued';
    this.errorMessage = undefined;
    this.emit('status_changed', this.status);
  }

  /** Marks a task that never started as stopped. */
  markStopped(): void {
    if (this.status !== 'queued') return;
    this.status = 'paused';
    this.emit('status_changed', this.status);
  }

  /** Discards all transferred data (and a finished file) so the next start begins at byte 0. */
  async reset(): Promise<void> {
    if (this.stopping) await this.stopping; // old connections must not write into the fresh file
    if (this.diskWriter) {
      await this.diskWriter.close();
      this.diskWriter = null;
    }
    await fs.promises.unlink(this.tempPath).catch(() => {});
    await fs.promises.unlink(`${this.tempPath}.meta`).catch(() => {});
    if (this.status === 'completed') {
      await fs.promises.unlink(this.savePath).catch(() => {});
    }
    this.segmenter = null;
    this.downloadedBytes = 0;
    this.speedBps = 0;
    this.etaSeconds = 0;
    this.completedAt = undefined;
    this.errorMessage = undefined;
    this.hashVerified = undefined;
    this.nameResolved = false;
    this.status = 'queued';
    this.emit('status_changed', this.status);
  }

  /** Saves the sidecar and closes the file handle (used on pause/error). */
  private async persistAndRelease(): Promise<void> {
    if (this.segmenter) {
      for (const s of this.segmenter.segments) {
        if (s.status !== 'completed') s.status = 'pending';
      }
    }
    if (this.diskWriter && this.segmenter) {
      await this.saveState().catch(() => {});
    }
    if (this.diskWriter) {
      await this.diskWriter.close();
      this.diskWriter = null;
    }
  }

  /** Moves to the first mirror not tried in this run. False when none is left. */
  private switchToNextMirror(): boolean {
    this.triedUrls.add(this.url);
    const next = this.mirrors.find((m) => !this.triedUrls.has(m));
    if (!next) return false;
    this.emit('mirror_switched', { from: this.url, to: next });
    this.url = next;
    return true;
  }

  /** Credentials typed for this download, or the saved login for its site. */
  private currentAuth(): DownloadTaskOptions['auth'] {
    return this.auth ?? this.options.authProvider?.(this.url);
  }

  /** Task-level retry with exponential backoff (probe failures, truncated single streams...). */
  private async executeWithRetry(): Promise<void> {
    let attempt = 0;
    while (!this.isShuttingDown) {
      try {
        await this.runDownload();
        return;
      } catch (err: unknown) {
        if (this.isShuttingDown) return;

        const fatal = err instanceof HttpStatusError && err.fatal;
        // A server that stopped serving the file (404, 403, 410...) mid-download: carry on from a
        // mirror, keeping what was downloaded. Not after a failed hash: the file itself was wrong.
        const toMirror = fatal && this.hashVerified !== false && this.switchToNextMirror();
        attempt = toMirror ? 0 : attempt + 1;
        this.retryCount = attempt;
        if (!toMirror && (fatal || attempt > this.maxRetries)) {
          throw err;
        }
        // The next attempt starts clean (else it would rethrow this error at once).
        this.fatalError = null;

        if (this.segmenter) {
          for (const s of this.segmenter.segments) {
            if (s.status !== 'completed') s.status = 'pending';
          }
        }
        if (this.diskWriter) {
          await this.diskWriter.close();
          this.diskWriter = null;
        }
        if (toMirror) continue;

        const jitter = Math.floor(Math.random() * 300);
        const backoffMs = Math.min(15000, 1000 * Math.pow(2, attempt - 1)) + jitter;
        this.emit('retrying', { attempt, maxRetries: this.maxRetries, backoffMs });
        await this.sleep(backoffMs);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.abortController?.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    });
  }

  /** Delegates video / media platform download to the bundled yt-dlp engine. */
  private async downloadViaYtDlp(): Promise<void> {
    this.isStreaming = true;
    const ytdlp = new YtDlpAdapter({
      id: this.id,
      url: this.url,
      outputDirectory: this.options.saveDirectory,
      filenameTemplate: this.options.filename && this.options.filename !== 'download.bin' ? this.filename : undefined,
      format: this.options.format,
      speedLimitBps: this.speedLimitBps,
      headers: this.headers,
    });

    this.ytDlpInstance = ytdlp;

    ytdlp.on('progress', (data) => {
      if (data.totalBytes) this.totalBytes = data.totalBytes;
      if (data.downloadedBytes) this.downloadedBytes = data.downloadedBytes;
      if (data.speedBps !== undefined) this.speedBps = data.speedBps;
      if (data.etaSeconds !== undefined) this.etaSeconds = data.etaSeconds;
      this.emit('progress', this.toJSON());
    });

    try {
      const finalFile = await ytdlp.download();
      if (this.isShuttingDown) return;
      this.savePath = finalFile;
      this.filename = path.basename(finalFile);
      if (fs.existsSync(finalFile)) {
        const stat = fs.statSync(finalFile);
        this.totalBytes = stat.size;
        this.downloadedBytes = stat.size;
      }
      this.markCompleted();
    } catch (err: unknown) {
      if (this.isShuttingDown) return;
      throw err;
    } finally {
      this.ytDlpInstance = null;
    }
  }

  private markCompleted(): void {
    this.status = 'completed';
    this.speedBps = 0;
    this.etaSeconds = 0;
    this.completedAt = Date.now();
    this.emit('status_changed', this.status);
    this.emit('completed', { savePath: this.savePath });
  }

  /** Internal download orchestrator. */
  private async runDownload(): Promise<void> {
    const isStreamUrl =
      /\.(m3u8|mpd)(\?|$)/i.test(this.url) ||
      this.url.includes('/m3u8') ||
      this.url.includes('/mpd') ||
      ['audio', 'mp3', 'best', 'm3u8', '1080p', '720p', '480p', '360p'].includes(this.options.format ?? '');

    if (DownloadTask.isMediaPlatformUrl(this.url) || isStreamUrl) {
      await this.downloadViaYtDlp();
      return;
    }

    const probe = await this.probeUrl();
    this.url = probe.finalUrl;

    if (probe.isStream) {
      await this.downloadViaYtDlp();
      return;
    }

    if (!this.nameResolved) {
      this.savePath = this.resolveDuplicateFilename(this.savePath);
      this.nameResolved = true;
    }

    // Decide whether previously downloaded data can be reused.
    const saved = await new DiskWriter({
      finalPath: this.savePath,
      tempPath: this.tempPath,
      totalBytes: probe.totalBytes,
    }).loadMetadata();
    const sameResource =
      probe.totalBytes > 0 &&
      fs.existsSync(this.tempPath) &&
      probe.acceptRanges &&
      ((this.segmenter && this.totalBytes === probe.totalBytes) ||
        (saved &&
          saved.totalBytes === probe.totalBytes &&
          (!saved.etag || !probe.etag || saved.etag === probe.etag) &&
          (!saved.lastModified || !probe.lastModified || saved.lastModified === probe.lastModified) &&
          saved.segments.length > 0));

    this.totalBytes = probe.totalBytes;
    this.etag = probe.etag;
    this.lastModified = probe.lastModified;
    this.mimeType = probe.mimeType;

    this.diskWriter = new DiskWriter({
      finalPath: this.savePath,
      tempPath: this.tempPath,
      totalBytes: this.totalBytes,
    });

    if (!sameResource) {
      // Stale or unusable partial data: start clean.
      await this.diskWriter.discard();
      this.segmenter = null;
    }
    await this.diskWriter.open();

    if (!this.segmenter) {
      this.segmenter = new DynamicSegmenter(this.totalBytes, this.connectionsLimit);
      if (sameResource && saved) {
        this.segmenter.restore(saved.segments);
      } else if (probe.acceptRanges) {
        this.segmenter.initializeUniform(this.isFtp() ? 1 : this.connectionsLimit);
      } else {
        this.segmenter.initializeUniform(1);
      }
    }

    this.downloadedBytes = this.segmenter.getDownloadedBytes();
    this.startProgressTracking();

    if (!probe.acceptRanges || this.totalBytes <= 0) {
      await this.downloadSingleConnection();
    } else {
      await this.downloadMultiConnection();
    }

    if (this.isShuttingDown) return;
    if (this.fatalError) throw this.fatalError;

    if (this.totalBytes > 0 && !this.segmenter.isComplete()) {
      throw new Error('La descarga terminó incompleta');
    }

    // Another download may have taken the name while this one ran.
    if (fs.existsSync(this.savePath) && this.onDuplicate !== 'overwrite') {
      this.savePath = this.resolveDuplicateFilename(this.savePath);
      this.diskWriter!.options.finalPath = this.savePath;
    }

    this.stopProgressTracking();
    // Flushing and moving a multi-GB file takes a while: show it instead of a frozen 100%.
    this.finishing = true;
    this.speedBps = 0;
    this.etaSeconds = 0;
    this.downloadedBytes = this.segmenter.getDownloadedBytes();
    this.emit('progress', this.toJSON());
    try {
      await this.diskWriter!.finalize(this.totalBytes > 0 ? this.totalBytes : undefined);
    } finally {
      this.finishing = false;
    }
    this.diskWriter = null;

    if (this.options.hashExpected && this.options.hashAlgorithm) {
      const match = await FileHasher.verify(
        this.savePath,
        this.options.hashExpected,
        this.options.hashAlgorithm
      );
      this.hashVerified = match;
      if (!match) {
        throw new HttpStatusError(
          400,
          `Verificación fallida: el hash ${this.options.hashAlgorithm.toUpperCase()} no coincide`
        );
      }
      this.emit('hash_verified', { verified: true, algorithm: this.options.hashAlgorithm });
    }

    this.downloadedBytes = this.totalBytes;
    this.markCompleted();
  }

  private isFtp(): boolean {
    return /^ftp:/i.test(this.url);
  }

  private async probeFtp(url: string): Promise<HttpProbeResult> {
    const info = await ftpProbe(url, { auth: this.currentAuth(), signal: this.abortController?.signal });
    return {
      url,
      finalUrl: url,
      totalBytes: info.totalBytes,
      acceptRanges: info.acceptRanges,
      filename: info.filename,
    };
  }

  /** Opens the byte stream for HTTP(S) or FTP sources. */
  private openStream(start: number, end?: number, signal?: AbortSignal): Promise<{ stream: NodeJS.ReadableStream }> {
    const sig = signal ?? this.abortController?.signal;
    if (this.isFtp()) {
      return ftpOpenStream(this.url, start, { auth: this.currentAuth(), signal: sig });
    }
    return HttpClient.requestRangeStream(this.url, start, end, {
      headers: this.headers,
      auth: this.currentAuth(),
      signal: sig,
    });
  }

  /** Probes primary URL, falling back to mirrors if primary fails. */
  private async probeUrl(): Promise<HttpProbeResult> {
    const urlsToTry = [this.url, ...this.mirrors];
    let lastError: Error | null = null;

    for (const targetUrl of urlsToTry) {
      try {
        const result = targetUrl.toLowerCase().startsWith('ftp:')
          ? await this.probeFtp(targetUrl)
          : await HttpClient.probe(targetUrl, {
              headers: this.headers,
              auth: this.currentAuth(),
              signal: this.abortController?.signal,
            });

        if (targetUrl !== this.url) {
          this.url = targetUrl; // Promote working mirror to primary
        }

        if (!this.nameResolved && result.filename && (!this.options.filename || this.options.filename === 'download.bin')) {
          this.filename = result.filename;
          this.savePath = path.join(this.options.saveDirectory, this.filename);
        }

        return result;
      } catch (err: unknown) {
        lastError = err as Error;
        if (this.isShuttingDown) break;
      }
    }

    throw lastError ?? new Error('Ni la URL ni los espejos respondieron');
  }

  /** Single-connection fallback pipeline (for non-Range servers or unknown length). */
  private async downloadSingleConnection(): Promise<void> {
    const seg = this.segmenter!.segments[0];
    // Without range support we cannot resume mid-file: always restart from 0.
    seg.current = seg.start;
    seg.status = 'downloading';

    const { stream } = await this.openStream(0, undefined);

    try {
      for await (const chunk of stream) {
        if (this.isShuttingDown) break;
        const buf = chunk as Buffer;
        await this.applyRateLimits(buf.length);
        if (this.isShuttingDown) break;
        await this.diskWriter!.writeChunk(buf, seg.current);
        seg.current += buf.length;
        seg.bytesDownloadedInWindow += buf.length;
        this.downloadedBytes = seg.current;
      }
    } catch (err) {
      if (this.isShuttingDown) return;
      throw err;
    }

    if (this.isShuttingDown) return;

    if (this.totalBytes > 0 && seg.current < this.totalBytes) {
      throw new Error('La conexión se cerró antes de terminar la descarga');
    }
    seg.status = 'completed';
    if (this.totalBytes <= 0) {
      this.totalBytes = seg.current;
      seg.end = Math.max(0, seg.current - 1);
    }
  }

  /** Multi-connection segmented pipeline with dynamic rebalancing (see segment-workers.ts). */
  private async downloadMultiConnection(): Promise<void> {
    const pending = this.segmenter!.segments.filter((s) => s.status !== 'completed').length;
    const poolSize = Math.max(1, Math.min(this.isFtp() ? 1 : this.connectionsLimit, pending));

    const pool = new SegmentWorkerPool({
      segmenter: this.segmenter!,
      hostLimiter: this.hostLimiter,
      watchdog: this.options.watchdog,
      currentUrl: () => this.url,
      isStopping: () => this.isShuttingDown,
      taskSignal: () => this.abortController?.signal,
      openStream: (start, end, signal) => this.openStream(start, end, signal),
      write: async (chunk, offset) => {
        await this.diskWriter!.writeChunk(chunk, offset);
      },
      applyRateLimits: (bytes) => this.applyRateLimits(bytes),
      isRateLimited: () => this.taskRateLimiter.getLimit() > 0 || (this.globalRateLimiter?.getLimit() ?? 0) > 0,
      sleep: (ms) => this.sleep(ms),
      onRetry: (attempt, maxRetries) => {
        this.retryCount = Math.max(this.retryCount, attempt);
        this.emit('retrying', { attempt, maxRetries, backoffMs: 0 });
      },
      emit: (event, data) => this.emit(event, data),
    });
    this.workerPool = pool;
    try {
      await pool.run(poolSize);
    } finally {
      this.workerPool = null;
    }
    if (pool.fatalError) this.fatalError = pool.fatalError;
  }

  /** Applies both task-level and global rate limits to a chunk. */
  private async applyRateLimits(bytes: number): Promise<void> {
    if (this.taskRateLimiter.getLimit() > 0) {
      await this.taskRateLimiter.acquire(bytes);
    }
    if (this.globalRateLimiter && this.globalRateLimiter.getLimit() > 0) {
      await this.globalRateLimiter.acquire(bytes);
    }
  }

  /** Saves state to the sidecar file for resumption. */
  private async saveState(): Promise<void> {
    if (!this.diskWriter || !this.segmenter) return;

    const segmentStates: SegmentState[] = this.segmenter.segments.map((s) => ({
      index: s.index,
      start: s.start,
      end: s.end,
      current: s.current,
      completed: s.status === 'completed',
    }));

    await this.diskWriter.saveMetadata({
      url: this.url,
      totalBytes: this.totalBytes,
      finalPath: this.savePath,
      etag: this.etag,
      lastModified: this.lastModified,
      segments: segmentStates,
      updatedAt: Date.now(),
    });
  }

  /** Periodic progress, speed, ETA calculation and crash-safe state checkpoints. */
  private startProgressTracking(): void {
    this.stopProgressTracking();
    this.speedSamples = [];
    this.lastStateSave = Date.now();
    this.lastTick = Date.now();
    this.progressTimer = setInterval(() => {
      if (this.isShuttingDown || !this.segmenter) return;

      const now = Date.now();
      const currentBytes = this.segmenter.getDownloadedBytes();
      this.downloadedBytes = currentBytes;

      this.speedSamples.push({ time: now, bytes: currentBytes });
      this.speedSamples = this.speedSamples.filter((s) => now - s.time <= 3000);

      if (this.speedSamples.length >= 2) {
        const oldest = this.speedSamples[0];
        const newest = this.speedSamples[this.speedSamples.length - 1];
        const timeDiffSec = (newest.time - oldest.time) / 1000;
        const bytesDiff = newest.bytes - oldest.bytes;
        this.speedBps = timeDiffSec > 0 ? Math.max(0, Math.round(bytesDiff / timeDiffSec)) : 0;
      } else {
        this.speedBps = 0;
      }

      const remainingBytes = Math.max(0, this.totalBytes - this.downloadedBytes);
      this.etaSeconds = this.speedBps > 0 && this.totalBytes > 0 ? Math.ceil(remainingBytes / this.speedBps) : 0;

      this.segmenter.updateSpeeds(now - this.lastTick);
      this.lastTick = now;
      this.workerPool?.tick(now);

      if (now - this.lastStateSave >= 3000) {
        this.lastStateSave = now;
        this.saveState().catch(() => {});
      }

      this.emit('progress', this.toJSON());
    }, 250);
    this.progressTimer.unref();
  }

  private stopProgressTracking(): void {
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  }

  /** Serializes current state to DownloadItem format. */
  toJSON(): DownloadItem {
    return {
      id: this.id,
      url: this.url,
      mirrors: this.mirrors,
      filename: this.filename,
      savePath: this.savePath,
      tempPath: this.tempPath,
      totalBytes: this.totalBytes,
      downloadedBytes: this.downloadedBytes,
      status: this.status,
      mimeType: this.mimeType,
      etag: this.etag,
      lastModified: this.lastModified,
      hashExpected: this.options.hashExpected,
      hashAlgorithm: this.options.hashAlgorithm,
      hashVerified: this.hashVerified,
      connectionsLimit: this.connectionsLimit,
      speedLimitBps: this.speedLimitBps,
      categoryId: this.categoryId,
      speedBps: this.speedBps,
      etaSeconds: this.etaSeconds,
      retryCount: this.retryCount,
      errorMessage: this.errorMessage,
      isStreaming: this.isStreaming,
      finishing: this.finishing || undefined,
      description: this.description,
      createdAt: this.createdAt,
      updatedAt: Date.now(),
      completedAt: this.completedAt,
      lastTryAt: this.lastTryAt,
      segments: this.segmenter ? this.segmenter.toPublicSegments(this.id) : [],
    };
  }
}
