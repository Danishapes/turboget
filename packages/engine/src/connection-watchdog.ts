import type { InternalSegment } from './segmenter.ts';

export interface WatchdogOptions {
  /** A new connection gets this long to speed up before it is judged (ms). */
  graceMs?: number;
  /** No data for this long: the connection is stuck (ms). */
  stallMs?: number;
  /** Slower than this fraction of the median speed counts as "far too slow". */
  slowRatio?: number;
  /** ...and it has to stay that slow for this long (ms). */
  slowForMs?: number;
  /** Reopens per segment, so a server that is slow everywhere is not hammered. */
  maxRestarts?: number;
  /** Not worth reopening when less than this is left (bytes). */
  minRemaining?: number;
}

const DEFAULTS: Required<WatchdogOptions> = {
  graceMs: 8000,
  stallMs: 12000,
  slowRatio: 0.2,
  slowForMs: 8000,
  maxRestarts: 3,
  minRemaining: 2 * 1024 * 1024,
};

/**
 * Finds connections that are stuck or far slower than the rest of the same download, so they
 * can be dropped and reopened: a new connection often gets a better route or server, and the
 * end of the download no longer waits on one crawling connection.
 */
export class ConnectionWatchdog {
  private readonly opts: Required<WatchdogOptions>;
  private slowSince = new Map<InternalSegment, number>();

  constructor(options: WatchdogOptions = {}) {
    this.opts = { ...DEFAULTS, ...options };
  }

  /** Returns the segments whose connection should be reopened now. */
  check(segments: InternalSegment[], now: number): InternalSegment[] {
    const o = this.opts;
    const active = segments.filter((s) => s.status === 'downloading' && s.openedAt !== undefined);
    const settled = active.filter((s) => now - s.openedAt! >= o.graceMs);
    const speeds = settled.map((s) => s.speedBps).sort((a, b) => a - b);
    const median = speeds.length ? speeds[Math.floor(speeds.length / 2)] : 0;
    const restart: InternalSegment[] = [];

    for (const s of settled) {
      if (s.restartRequested || (s.restarts ?? 0) >= o.maxRestarts || s.end - s.current + 1 < o.minRemaining) {
        this.slowSince.delete(s);
        continue;
      }
      const lastData = s.lastDataAt ?? s.openedAt!;
      if (now - lastData >= o.stallMs) {
        restart.push(s);
        this.slowSince.delete(s);
        continue;
      }
      // "Slow" only means something next to other connections of the same download.
      const slow = speeds.length >= 3 && median > 0 && s.speedBps < median * o.slowRatio;
      if (!slow) {
        this.slowSince.delete(s);
        continue;
      }
      const since = this.slowSince.get(s) ?? now;
      this.slowSince.set(s, since);
      if (now - since >= o.slowForMs) {
        restart.push(s);
        this.slowSince.delete(s);
      }
    }

    for (const s of this.slowSince.keys()) {
      if (!settled.includes(s)) this.slowSince.delete(s);
    }
    return restart;
  }
}
