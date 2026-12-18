import { HttpStatusError } from './http-client.ts';
import type { DynamicSegmenter, InternalSegment } from './segmenter.ts';
import { ConnectionWatchdog } from './connection-watchdog.ts';
import type { WatchdogOptions } from './connection-watchdog.ts';
import { HostConnectionLimiter } from './host-limiter.ts';

const SEGMENT_MAX_FAILURES = 8;

/** What the pool needs from its download. */
export interface SegmentWorkerContext {
  segmenter: DynamicSegmenter;
  hostLimiter?: HostConnectionLimiter;
  watchdog?: WatchdogOptions;
  currentUrl(): string;
  /** Paused or canceled: every worker leaves as soon as it can. */
  isStopping(): boolean;
  /** Aborts when the whole download stops. */
  taskSignal(): AbortSignal | undefined;
  openStream(start: number, end: number, signal: AbortSignal): Promise<{ stream: NodeJS.ReadableStream }>;
  write(chunk: Buffer, offset: number): Promise<void>;
  applyRateLimits(bytes: number): Promise<void>;
  /** Speed limits make every connection slow on purpose: then nothing counts as "too slow". */
  isRateLimited(): boolean;
  /** Resolves early when the download stops. */
  sleep(ms: number): Promise<void>;
  onRetry(attempt: number, maxRetries: number): void;
  emit(event: string, data: unknown): void;
}

/** What a worker does after one pass on a segment. */
interface WorkerStep {
  stop: boolean;
  /** Back-off before the next attempt, taken after the server slot is given back. */
  waitMs?: number;
}

/**
 * The connections of one multi-connection download. Each worker takes a pending segment
 * (or splits off part of the slowest one), downloads it and repeats. A watchdog reopens
 * connections that get stuck or crawl far behind the others, and a per-server cap is shared
 * with every other download.
 */
export class SegmentWorkerPool {
  /** First error that makes the whole download fail. */
  public fatalError: Error | null = null;
  private readonly ctx: SegmentWorkerContext;
  private readonly watchdog: ConnectionWatchdog;
  /** The open connection of each segment, so one can be reopened alone. */
  private connections = new Map<InternalSegment, AbortController>();
  private activeWorkers = 0;

  constructor(ctx: SegmentWorkerContext) {
    this.ctx = ctx;
    this.watchdog = new ConnectionWatchdog(ctx.watchdog);
  }

  /** Runs `size` workers until the file is done, the download stops or fails. Never throws. */
  async run(size: number): Promise<void> {
    const workers: Array<Promise<void>> = [];
    for (let i = 0; i < size; i++) workers.push(this.worker());
    await Promise.all(workers);
  }

  /** Called on every progress tick: reopens connections that are stuck or far too slow. */
  tick(now: number): void {
    if (this.ctx.isRateLimited()) return;
    for (const seg of this.watchdog.check(this.ctx.segmenter.segments, now)) this.restart(seg);
  }

  private async worker(): Promise<void> {
    const state = { failures: 0 };
    this.activeWorkers++;
    try {
      while (!this.ctx.isStopping() && !this.fatalError) {
        const limiter = this.ctx.hostLimiter;
        const release = limiter
          ? await limiter.acquire(HostConnectionLimiter.hostOf(this.ctx.currentUrl()), this.ctx.taskSignal())
          : () => {};
        if (!release) break; // paused or deleted while waiting for a slot
        let step: WorkerStep;
        try {
          step = await this.workOnce(state);
        } finally {
          release();
        }
        if (step.stop) break;
        if (step.waitMs) await this.ctx.sleep(step.waitMs);
      }
    } finally {
      this.activeWorkers--;
    }
  }

  /** One connection on one segment, from opening it until it ends, fails or is reopened. */
  private async workOnce(state: { failures: number }): Promise<WorkerStep> {
    const { segmenter } = this.ctx;
    let seg = segmenter.segments.find((s) => s.status === 'pending');
    if (!seg) {
      seg = segmenter.trySplitSlowestSegment() ?? undefined;
      if (seg) this.ctx.emit('segment_split', { newSegmentIndex: seg.index });
    }
    if (!seg) return { stop: true };

    seg.status = 'downloading';
    seg.openedAt = undefined;
    seg.lastDataAt = undefined;
    const startCurrent = seg.current;
    const conn = new AbortController();
    this.connections.set(seg, conn);
    const task = this.ctx.taskSignal();
    const signal = task ? AbortSignal.any([task, conn.signal]) : conn.signal;

    try {
      const { stream } = await this.ctx.openStream(seg.current, seg.end, signal);
      seg.openedAt = Date.now();

      for await (const chunk of stream) {
        if (this.ctx.isStopping() || seg.restartRequested) break;
        const buf = chunk as Buffer;

        await this.ctx.applyRateLimits(buf.length);
        if (this.ctx.isStopping()) break;

        // Never write past this segment's end: a neighbour owns those bytes.
        const room = seg.end - seg.current + 1;
        const slice = buf.length > room ? buf.subarray(0, Math.max(0, room)) : buf;
        if (slice.length > 0) {
          await this.ctx.write(slice, seg.current);
          seg.current += slice.length;
          seg.bytesDownloadedInWindow += slice.length;
          seg.lastDataAt = Date.now();
        }
        if (seg.current > seg.end) break;
      }

      if (this.ctx.isStopping()) {
        seg.status = 'pending';
        return { stop: true };
      }
      if (seg.current > seg.end) {
        seg.status = 'completed';
        seg.restartRequested = false;
        state.failures = 0;
        return { stop: false };
      }
      if (this.takeRestart(seg)) return { stop: false };

      // Stream ended early without an error: treat as a transient failure.
      seg.status = 'pending';
      if (seg.current === startCurrent) state.failures++;
      else state.failures = 0;
      if (state.failures > SEGMENT_MAX_FAILURES) {
        this.fatalError = new Error('El servidor cerró la conexión repetidamente sin enviar datos');
        return { stop: true };
      }
      return { stop: false, waitMs: Math.min(5000, 300 * Math.pow(2, state.failures)) };
    } catch (err: unknown) {
      seg.status = 'pending';
      if (this.ctx.isStopping()) return { stop: true };
      if (this.takeRestart(seg)) return { stop: false };

      if (err instanceof HttpStatusError && err.fatal) {
        this.fatalError = err;
        return { stop: true };
      }
      if (this.serverRefusesExtraConnection(err, seg, startCurrent)) return { stop: true };
      if (seg.current > startCurrent) state.failures = 0;
      state.failures++;
      if (state.failures > SEGMENT_MAX_FAILURES) {
        this.fatalError = err as Error;
        return { stop: true };
      }
      this.ctx.onRetry(state.failures, SEGMENT_MAX_FAILURES);
      return { stop: false, waitMs: Math.min(8000, 400 * Math.pow(2, state.failures - 1)) + Math.random() * 200 };
    } finally {
      if (this.connections.get(seg) === conn) this.connections.delete(seg);
    }
  }

  /** A connection dropped on purpose by the watchdog goes straight back to the pool, no penalty. */
  private takeRestart(seg: InternalSegment): boolean {
    if (!seg.restartRequested) return false;
    seg.restartRequested = false;
    seg.status = 'pending';
    return true;
  }

  /** Drops one connection so a worker reopens it. */
  private restart(seg: InternalSegment): void {
    const conn = this.connections.get(seg);
    if (!conn) return;
    seg.restartRequested = true;
    seg.restarts = (seg.restarts ?? 0) + 1;
    this.ctx.emit('connection_restarted', { segmentIndex: seg.index, restarts: seg.restarts });
    conn.abort();
  }

  /**
   * HTTP 429/503 on an extra connection while the others keep receiving data means the server
   * limits connections per client: carry on with fewer instead of insisting with this one.
   */
  private serverRefusesExtraConnection(err: unknown, seg: InternalSegment, startCurrent: number): boolean {
    if (!(err instanceof HttpStatusError) || (err.statusCode !== 429 && err.statusCode !== 503)) return false;
    if (seg.current !== startCurrent || this.activeWorkers <= 1) return false;
    const now = Date.now();
    const othersFlowing = this.ctx.segmenter.segments.some(
      (s) => s !== seg && s.status === 'downloading' && s.lastDataAt !== undefined && now - s.lastDataAt < 5000
    );
    if (othersFlowing) this.ctx.emit('connection_limited', { statusCode: err.statusCode });
    return othersFlowing;
  }
}
