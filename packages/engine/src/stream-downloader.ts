import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import type { HlsSegment } from './hls-parser.ts';

const execAsync = promisify(exec);

export interface StreamDownloaderOptions {
  id: string;
  segments: HlsSegment[];
  outputFilePath: string;
  tempDirectory: string;
  concurrency?: number;
  headers?: Record<string, string>;
}

export class StreamDownloader extends EventEmitter {
  public readonly id: string;
  public readonly segments: HlsSegment[];
  public readonly outputFilePath: string;
  public readonly tempDirectory: string;
  public readonly concurrency: number;
  public readonly headers?: Record<string, string>;

  private isCanceled = false;
  private downloadedSegments = 0;
  private totalBytes = 0;

  constructor(options: StreamDownloaderOptions) {
    super();
    this.id = options.id;
    this.segments = options.segments;
    this.outputFilePath = options.outputFilePath;
    this.tempDirectory = path.join(options.tempDirectory, `stream-${options.id}`);
    this.concurrency = options.concurrency ?? 8;
    this.headers = options.headers;
  }

  /**
   * Downloads all segments with multi-threaded concurrency and joins them via FFmpeg.
   */
  public async start(): Promise<string> {
    this.isCanceled = false;
    this.downloadedSegments = 0;
    this.totalBytes = 0;

    fs.mkdirSync(this.tempDirectory, { recursive: true });

    // Worker queue pattern for parallel segment fetching
    let nextIndex = 0;
    const total = this.segments.length;

    const worker = async (): Promise<void> => {
      while (nextIndex < total && !this.isCanceled) {
        const segIdx = nextIndex++;
        const segment = this.segments[segIdx];
        await this.downloadSegment(segment, segIdx);
        this.downloadedSegments++;

        this.emit('progress', {
          id: this.id,
          downloadedSegments: this.downloadedSegments,
          totalSegments: total,
          totalBytes: this.totalBytes,
          percent: Math.round((this.downloadedSegments / total) * 100),
        });
      }
    };

    const workers: Promise<void>[] = [];
    const activeConcurrency = Math.min(this.concurrency, total);
    for (let i = 0; i < activeConcurrency; i++) {
      workers.push(worker());
    }

    await Promise.all(workers);

    if (this.isCanceled) {
      throw new Error('Stream download canceled');
    }

    // Remux / Concat segments to final file
    const finalFile = await this.remuxSegments();
    return finalFile;
  }

  public cancel(): void {
    this.isCanceled = true;
    this.cleanupTemp();
  }

  private async downloadSegment(segment: HlsSegment, index: number): Promise<void> {
    const chunkFileName = `chunk-${String(index).padStart(6, '0')}.ts`;
    const chunkPath = path.join(this.tempDirectory, chunkFileName);

    const res = await fetch(segment.url, {
      headers: this.headers,
    });

    if (!res.ok) {
      throw new Error(`Failed to download segment #${index} (${res.status} ${res.statusText})`);
    }

    const arrayBuffer = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    this.totalBytes += buffer.length;
    await fs.promises.writeFile(chunkPath, buffer);
  }

  /**
   * Joins segments using FFmpeg `-c copy` without transcoding for maximum speed.
   * If FFmpeg is not installed, falls back to direct binary stream concatenation.
   */
  private async remuxSegments(): Promise<string> {
    const chunkFiles = fs
      .readdirSync(this.tempDirectory)
      .filter((f) => f.startsWith('chunk-') && f.endsWith('.ts'))
      .sort();

    // Create FFmpeg concat list file
    const concatListPath = path.join(this.tempDirectory, 'concat_list.txt');
    const concatContent = chunkFiles
      .map((f) => `file '${path.join(this.tempDirectory, f).replace(/'/g, "'\\''")}'`)
      .join('\n');
    fs.writeFileSync(concatListPath, concatContent, 'utf-8');

    const hasFfmpeg = await this.checkFfmpegAvailable();

    if (hasFfmpeg) {
      // Fast remux to .mp4 with stream copy
      const finalMp4 = this.outputFilePath.endsWith('.mp4')
        ? this.outputFilePath
        : `${this.outputFilePath}.mp4`;

      const cmd = `ffmpeg -y -f concat -safe 0 -i "${concatListPath}" -c copy "${finalMp4}"`;
      try {
        await execAsync(cmd);
        this.cleanupTemp();
        return finalMp4;
      } catch (err) {
        console.warn('FFmpeg remux failed, falling back to binary concatenation:', err);
      }
    }

    // Fallback: Direct binary stream concatenation into output file (.ts)
    const finalTs = this.outputFilePath.endsWith('.ts')
      ? this.outputFilePath
      : `${this.outputFilePath}.ts`;

    const outStream = fs.createWriteStream(finalTs);
    for (const chunk of chunkFiles) {
      const chunkPath = path.join(this.tempDirectory, chunk);
      const data = fs.readFileSync(chunkPath);
      outStream.write(data);
    }
    await new Promise<void>((resolve) => outStream.end(() => resolve()));

    this.cleanupTemp();
    return finalTs;
  }

  private async checkFfmpegAvailable(): Promise<boolean> {
    try {
      await execAsync('ffmpeg -version');
      return true;
    } catch {
      return false;
    }
  }

  private cleanupTemp(): void {
    try {
      if (fs.existsSync(this.tempDirectory)) {
        fs.rmSync(this.tempDirectory, { recursive: true, force: true });
      }
    } catch {}
  }
}
