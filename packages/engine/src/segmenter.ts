import type { DownloadSegment } from '@turboget/shared';

export interface InternalSegment {
  index: number;
  start: number;
  end: number;
  current: number;
  status: 'pending' | 'downloading' | 'completed' | 'error';
  speedBps: number;
  bytesDownloadedInWindow: number;
}

export class DynamicSegmenter {
  public segments: InternalSegment[] = [];
  public readonly totalBytes: number;
  public readonly maxConnections: number;
  public readonly minSplitSize: number;

  constructor(
    totalBytes: number,
    maxConnections: number = 8,
    minSplitSize = 512 * 1024 // 512 KB minimum split threshold
  ) {
    this.totalBytes = totalBytes;
    this.maxConnections = maxConnections;
    this.minSplitSize = minSplitSize;
  }

  /**
   * Initializes initial uniform segments across the file.
   */
  initializeUniform(numConnections?: number): void {
    this.segments = [];
    const count = Math.min(
      Math.max(1, numConnections ?? this.maxConnections),
      this.totalBytes > 0 ? Math.max(1, Math.floor(this.totalBytes / this.minSplitSize)) : 1
    );

    if (count <= 1 || this.totalBytes <= 0) {
      this.segments.push({
        index: 0,
        start: 0,
        end: this.totalBytes > 0 ? this.totalBytes - 1 : 0,
        current: 0,
        status: 'pending',
        speedBps: 0,
        bytesDownloadedInWindow: 0,
      });
      return;
    }

    const chunkSize = Math.floor(this.totalBytes / count);
    for (let i = 0; i < count; i++) {
      const start = i * chunkSize;
      const end = i === count - 1 ? this.totalBytes - 1 : (i + 1) * chunkSize - 1;
      this.segments.push({
        index: i,
        start,
        end,
        current: start,
        status: 'pending',
        speedBps: 0,
        bytesDownloadedInWindow: 0,
      });
    }
  }

  /**
   * Restores segments from previously persisted state for resumption.
   */
  restore(savedSegments: Array<{ index: number; start: number; end: number; current: number; completed?: boolean }>): void {
    this.segments = savedSegments.map((s) => ({
      index: s.index,
      start: s.start,
      end: s.end,
      current: s.current,
      status: s.completed || s.current > s.end ? 'completed' : 'pending',
      speedBps: 0,
      bytesDownloadedInWindow: 0,
    }));
  }

  /**
   * Calculates total downloaded bytes across all segments.
   */
  getDownloadedBytes(): number {
    if (this.totalBytes <= 0) {
      return this.segments.reduce((acc, s) => acc + Math.max(0, s.current - s.start), 0);
    }
    return this.segments.reduce((acc, s) => {
      const downloaded = Math.max(0, s.current - s.start);
      return acc + Math.min(downloaded, s.end - s.start + 1);
    }, 0);
  }

  /**
   * Checks if all segments are completed.
   */
  isComplete(): boolean {
    if (this.segments.length === 0) return false;
    return this.segments.every((s) => s.status === 'completed' || s.current > s.end);
  }

  /**
   * Dynamic Segment Splitting:
   * When a connection is idle, finds the active segment with the largest remaining unfinished span.
   * If the remaining span >= 2 * minSplitSize, splits it in half and returns the new segment.
   */
  trySplitSlowestSegment(): InternalSegment | null {
    let candidate: InternalSegment | null = null;
    let maxRemaining = 0;

    for (const seg of this.segments) {
      if (seg.status === 'downloading') {
        const remaining = seg.end - seg.current;
        if (remaining > maxRemaining) {
          maxRemaining = remaining;
          candidate = seg;
        }
      }
    }

    if (!candidate || maxRemaining < this.minSplitSize * 2) {
      return null; // Not enough remaining bytes to justify a split
    }

    // Split in half
    const half = Math.floor(maxRemaining / 2);
    const originalEnd = candidate.end;
    const splitPoint = candidate.current + half;

    // Adjust candidate's end
    candidate.end = splitPoint;

    // Create new segment
    const newSegment: InternalSegment = {
      index: this.segments.length,
      start: splitPoint + 1,
      end: originalEnd,
      current: splitPoint + 1,
      status: 'pending',
      speedBps: 0,
      bytesDownloadedInWindow: 0,
    };

    this.segments.push(newSegment);
    return newSegment;
  }

  /**
   * Maps internal segments to public DownloadSegment format.
   */
  toPublicSegments(downloadId: string): DownloadSegment[] {
    return this.segments.map((s) => ({
      id: `${downloadId}-seg-${s.index}`,
      downloadId,
      segmentIndex: s.index,
      startByte: s.start,
      endByte: s.end,
      currentByte: s.current,
      status: s.status,
      speedBps: s.speedBps,
    }));
  }
}
