import type { DownloadSegment } from '@turboget/shared';

export interface InternalSegment {
  index: number;
  start: number;
  end: number;
  current: number;
  status: 'pending' | 'downloading' | 'completed' | 'error';
  /** Smoothed speed of the connection working on this segment. */
  speedBps: number;
  bytesDownloadedInWindow: number;
  /** When the current connection started receiving (ms); unset while it connects. */
  openedAt?: number;
  /** Last time data arrived for this segment (ms). */
  lastDataAt?: number;
  /** Times its connection was dropped and reopened for being stuck or far too slow. */
  restarts?: number;
  /** The worker must drop this connection and open a fresh one. */
  restartRequested?: boolean;
}

/** Weight of the newest sample in the smoothed speed (250 ms ticks: about one second of memory). */
const SPEED_SMOOTHING = 0.25;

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

  /** Turns the bytes counted since the last call into a smoothed speed for each segment. */
  updateSpeeds(elapsedMs: number): void {
    for (const s of this.segments) {
      const instant = elapsedMs > 0 ? (s.bytesDownloadedInWindow * 1000) / elapsedMs : 0;
      s.speedBps = s.status === 'downloading' ? Math.round(s.speedBps * (1 - SPEED_SMOOTHING) + instant * SPEED_SMOOTHING) : 0;
      s.bytesDownloadedInWindow = 0;
    }
  }

  /** Average speed of the active connections other than `except` that are already receiving data. */
  private averageSpeed(except?: InternalSegment): number {
    const speeds = this.segments
      .filter((s) => s !== except && s.status === 'downloading' && s.speedBps > 0)
      .map((s) => s.speedBps);
    return speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
  }

  /**
   * Dynamic Segment Splitting, called when a connection runs out of work.
   * Helps the segment that will take longest to finish (remaining bytes / its speed), not just
   * the biggest one: a slow connection with less left is often the real bottleneck.
   * The rest is shared so both connections should finish at the same time: a slow one keeps
   * only a small part and the new connection takes the bulk.
   */
  trySplitSlowestSegment(): InternalSegment | null {
    let candidate: InternalSegment | null = null;
    let worstSeconds = -1;
    const overall = this.averageSpeed();

    for (const seg of this.segments) {
      if (seg.status !== 'downloading') continue;
      const remaining = seg.end - seg.current + 1;
      if (remaining < this.minSplitSize * 2) continue; // too little left to justify a new connection
      // A connection that has not received anything yet is assumed to be average.
      const speed = seg.speedBps > 0 ? seg.speedBps : overall > 0 ? overall : 1;
      const seconds = remaining / speed;
      if (seconds > worstSeconds) {
        worstSeconds = seconds;
        candidate = seg;
      }
    }

    if (!candidate) return null;

    const remaining = candidate.end - candidate.current + 1;
    const others = this.averageSpeed(candidate);
    const own = candidate.speedBps > 0 ? candidate.speedBps : others; // no data yet: assume average
    const helper = others || own; // the new connection should run like the others
    let keep = own > 0 && helper > 0 ? Math.floor((remaining * own) / (own + helper)) : Math.floor(remaining / 2);
    keep = Math.min(Math.max(keep, this.minSplitSize), remaining - this.minSplitSize);

    const originalEnd = candidate.end;
    const splitPoint = candidate.current + keep - 1; // last byte the current connection keeps
    candidate.end = splitPoint;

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
