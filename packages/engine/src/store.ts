import * as fs from 'node:fs';
import * as path from 'node:path';
import type { DownloadQueue, HashAlgorithm, DownloadStatus } from '@turboget/shared';

/** Everything needed to rebuild a download after the app restarts. */
export interface StoredDownload {
  id: string;
  url: string;
  mirrors: string[];
  filename: string;
  saveDirectory: string;
  savePath: string;
  headers?: Record<string, string>;
  auth?: { username: string; password: string; type?: 'basic' | 'digest' | 'ntlm' };
  connectionsLimit: number;
  speedLimitBps: number;
  categoryId?: string;
  queueId: string;
  description?: string;
  format?: string;
  hashExpected?: string;
  hashAlgorithm?: HashAlgorithm;
  onDuplicate?: 'rename' | 'overwrite';
  status: DownloadStatus;
  totalBytes: number;
  downloadedBytes: number;
  etag?: string;
  lastModified?: string;
  mimeType?: string;
  createdAt: number;
  completedAt?: number;
  lastTryAt?: number;
  errorMessage?: string;
  isStreaming?: boolean;
}

export interface StoreFile {
  version: 1;
  downloads: StoredDownload[];
  queues: DownloadQueue[];
}

/** Small JSON persistence layer with atomic, debounced writes. */
export class DownloadStore {
  private timer: NodeJS.Timeout | null = null;
  private writing: Promise<void> = Promise.resolve();
  private pending: (() => StoreFile) | null = null;

  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  load(): StoreFile {
    for (const candidate of [this.filePath, `${this.filePath}.bak`]) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as StoreFile;
        if (parsed && Array.isArray(parsed.downloads)) {
          return { version: 1, downloads: parsed.downloads, queues: parsed.queues ?? [] };
        }
      } catch {
        // try the backup next
      }
    }
    return { version: 1, downloads: [], queues: [] };
  }

  /** Coalesces bursts of changes into one write. */
  schedule(snapshot: () => StoreFile, delayMs = 800): void {
    this.pending = snapshot;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delayMs);
    this.timer.unref?.();
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const snapshot = this.pending;
    this.pending = null;
    if (!snapshot) return this.writing;
    const data = JSON.stringify(snapshot());
    this.writing = this.writing.then(async () => {
      try {
        await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
        const tmp = `${this.filePath}.tmp`;
        await fs.promises.writeFile(tmp, data, 'utf-8');
        await fs.promises.copyFile(this.filePath, `${this.filePath}.bak`).catch(() => {});
        await fs.promises.rename(tmp, this.filePath);
      } catch {
        // Persistence must never crash the engine.
      }
    });
    return this.writing;
  }
}
