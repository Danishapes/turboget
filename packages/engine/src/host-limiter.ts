/**
 * Caps the open connections to each server across every download. Many servers cut off or
 * ban clients that open too many at once, so this keeps a high per-download setting safe.
 * A limit of 0 means no cap.
 */
export class HostConnectionLimiter {
  private limit: number;
  private active = new Map<string, number>();
  private waiting = new Map<string, Array<() => void>>();

  constructor(limit = 0) {
    this.limit = HostConnectionLimiter.normalize(limit);
  }

  private static normalize(n: number): number {
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  /** The server part of a URL ("host:port"), used as the key. */
  static hostOf(url: string): string {
    try {
      return new URL(url).host.toLowerCase();
    } catch {
      return url;
    }
  }

  getLimit(): number {
    return this.limit;
  }

  setLimit(n: number): void {
    this.limit = HostConnectionLimiter.normalize(n);
    for (const host of Array.from(this.waiting.keys())) this.wakeNext(host);
  }

  /** Connections currently open to the host. */
  activeFor(host: string): number {
    return this.active.get(host) ?? 0;
  }

  /**
   * Waits for a free slot for the host. Resolves with a function that gives the slot back,
   * or with null if `signal` aborts first (the download was paused or deleted).
   */
  acquire(host: string, signal?: AbortSignal): Promise<(() => void) | null> {
    if (signal?.aborted) return Promise.resolve(null);
    if (this.hasRoom(host)) return Promise.resolve(this.take(host));

    return new Promise((resolve) => {
      const onAbort = () => {
        const list = this.waiting.get(host);
        const i = list ? list.indexOf(wake) : -1;
        if (list && i >= 0) list.splice(i, 1);
        if (list && list.length === 0) this.waiting.delete(host);
        resolve(null);
      };
      const wake = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve(this.take(host));
      };
      const list = this.waiting.get(host) ?? [];
      list.push(wake);
      this.waiting.set(host, list);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private hasRoom(host: string): boolean {
    return this.limit === 0 || this.activeFor(host) < this.limit;
  }

  private take(host: string): () => void {
    this.active.set(host, this.activeFor(host) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = this.activeFor(host) - 1;
      if (left > 0) this.active.set(host, left);
      else this.active.delete(host);
      this.wakeNext(host);
    };
  }

  private wakeNext(host: string): void {
    const list = this.waiting.get(host);
    while (list && list.length > 0 && this.hasRoom(host)) {
      list.shift()!();
    }
    if (list && list.length === 0) this.waiting.delete(host);
  }
}
