import * as fs from 'node:fs';
import * as path from 'node:path';

export interface DiskWriterOptions {
  finalPath: string;
  tempPath: string;
  totalBytes: number;
}

export interface SegmentState {
  index: number;
  start: number;
  end: number;
  current: number;
  completed: boolean;
}

export interface PartMetadata {
  url: string;
  totalBytes: number;
  finalPath: string;
  etag?: string;
  lastModified?: string;
  segments: SegmentState[];
  updatedAt: number;
}

/**
 * Handles zero-RAM-bloat file writing directly to calculated byte offsets.
 * Pre-allocates disk space, coordinates atomic multi-connection writes,
 * and maintains crash-proof recovery state via .tgpart sidecar metadata.
 */
export class DiskWriter {
  public readonly options: DiskWriterOptions;
  private fd: number | null = null;
  private metadataPath: string;
  private isOpen = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: DiskWriterOptions) {
    this.options = options;
    this.metadataPath = `${options.tempPath}.meta`;
  }

  /**
   * Initializes target directory, opens file descriptor, and pre-allocates space.
   */
  async open(): Promise<void> {
    if (this.isOpen && this.fd !== null) return;

    const dir = path.dirname(this.options.tempPath);
    await fs.promises.mkdir(dir, { recursive: true });

    // Open in 'r+' if exists to resume, otherwise 'w+' to create
    let flags = 'w+';
    if (fs.existsSync(this.options.tempPath)) {
      flags = 'r+';
    }

    this.fd = await new Promise<number>((resolve, reject) => {
      fs.open(this.options.tempPath, flags, (err, fd) => {
        if (err) reject(err);
        else resolve(fd);
      });
    });

    this.isOpen = true;

    // Pre-allocate space if totalBytes is known and file is new or smaller
    if (this.options.totalBytes > 0) {
      const stats = await new Promise<fs.Stats>((resolve, reject) => {
        fs.fstat(this.fd!, (err, s) => {
          if (err) reject(err);
          else resolve(s);
        });
      });

      if (stats.size < this.options.totalBytes) {
        await new Promise<void>((resolve, reject) => {
          fs.ftruncate(this.fd!, this.options.totalBytes, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }
    }
  }

  /**
   * Writes a buffer chunk directly to an exact byte offset in the file.
   * Completely bypasses buffering in RAM.
   */
  async writeChunk(buffer: Buffer, fileOffset: number): Promise<number> {
    if (!this.isOpen || this.fd === null) {
      throw new Error('DiskWriter is not open');
    }

    return new Promise<number>((resolve, reject) => {
      fs.write(this.fd!, buffer, 0, buffer.length, fileOffset, (err, bytesWritten) => {
        if (err) reject(err);
        else resolve(bytesWritten);
      });
    });
  }

  /**
   * Flushes kernel buffers to physical disk.
   */
  async sync(): Promise<void> {
    if (this.isOpen && this.fd !== null) {
      await new Promise<void>((resolve, reject) => {
        fs.fsync(this.fd!, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }
  }

  /**
   * Saves crash-proof segment metadata to sidecar file.
   */
  async saveMetadata(metadata: PartMetadata): Promise<void> {
    metadata.updatedAt = Date.now();
    const tempMeta = `${this.metadataPath}.tmp`;
    await fs.promises.writeFile(tempMeta, JSON.stringify(metadata, null, 2), 'utf-8');
    await fs.promises.rename(tempMeta, this.metadataPath);
  }

  /**
   * Reads saved segment metadata if resuming an interrupted download.
   */
  async loadMetadata(): Promise<PartMetadata | null> {
    try {
      if (!fs.existsSync(this.metadataPath)) return null;
      const content = await fs.promises.readFile(this.metadataPath, 'utf-8');
      return JSON.parse(content) as PartMetadata;
    } catch {
      return null;
    }
  }

  /**
   * Finalizes the file: flushes, closes file descriptor, renames temp to final,
   * and removes temporary sidecar metadata.
   */
  async finalize(finalSize?: number): Promise<string> {
    if (this.isOpen && this.fd !== null) {
      if (finalSize !== undefined && finalSize >= 0) {
        const fd = this.fd;
        await new Promise<void>((resolve, reject) =>
          fs.ftruncate(fd, finalSize, (err) => (err ? reject(err) : resolve()))
        );
      }
      await this.sync();
      await new Promise<void>((resolve, reject) => {
        fs.close(this.fd!, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      this.isOpen = false;
      this.fd = null;
    }

    const finalDir = path.dirname(this.options.finalPath);
    await fs.promises.mkdir(finalDir, { recursive: true });

    // Atomic move temp file to final destination
    if (fs.existsSync(this.options.finalPath)) {
      await fs.promises.unlink(this.options.finalPath);
    }
    try {
      await fs.promises.rename(this.options.tempPath, this.options.finalPath);
    } catch (err: any) {
      // Temp dir and destination live on different drives: copy then remove.
      if (err?.code !== 'EXDEV') throw err;
      await fs.promises.copyFile(this.options.tempPath, this.options.finalPath);
      await fs.promises.unlink(this.options.tempPath).catch(() => {});
    }

    // Clean up metadata
    if (fs.existsSync(this.metadataPath)) {
      await fs.promises.unlink(this.metadataPath).catch(() => {});
    }

    return this.options.finalPath;
  }

  /** Removes temp data and sidecar so a download restarts from byte 0. */
  async discard(): Promise<void> {
    await this.close();
    await fs.promises.unlink(this.options.tempPath).catch(() => {});
    await fs.promises.unlink(this.metadataPath).catch(() => {});
  }

  /**
   * Closes without finalizing (e.g. pause or cancel).
   */
  async close(): Promise<void> {
    if (this.isOpen && this.fd !== null) {
      await this.sync().catch(() => {});
      await new Promise<void>((resolve) => {
        fs.close(this.fd!, () => resolve());
      });
      this.isOpen = false;
      this.fd = null;
    }
  }
}
