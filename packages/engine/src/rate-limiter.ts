/**
 * Token Bucket Bandwidth Governor.
 * Accurately limits download throughput globally or per connection/task
 * by delaying chunk processing when tokens are exhausted.
 */
export class RateLimiter {
  private bytesPerSecond: number;
  private tokens: number;
  private maxTokens: number;
  private lastRefill: number;
  private intervalMs = 50; // Refill 20 times per second for smooth flow

  constructor(bytesPerSecond = 0) {
    this.bytesPerSecond = bytesPerSecond;
    this.maxTokens = Math.max(bytesPerSecond, 64 * 1024);
    this.tokens = this.maxTokens;
    this.lastRefill = Date.now();
  }

  /**
   * Set new speed limit in bytes per second (0 = unlimited).
   */
  setLimit(bytesPerSecond: number): void {
    this.bytesPerSecond = bytesPerSecond;
    this.maxTokens = Math.max(bytesPerSecond, 64 * 1024);
    this.tokens = Math.min(this.tokens, this.maxTokens);
  }

  /**
   * Get current speed limit in bytes per second.
   */
  getLimit(): number {
    return this.bytesPerSecond;
  }

  /**
   * Refills tokens based on elapsed wall-clock time.
   */
  private refill(): void {
    if (this.bytesPerSecond <= 0) return;

    const now = Date.now();
    const elapsed = now - this.lastRefill;
    if (elapsed > 0) {
      const addedTokens = (this.bytesPerSecond * elapsed) / 1000;
      this.tokens = Math.min(this.maxTokens, this.tokens + addedTokens);
      this.lastRefill = now;
    }
  }

  /**
   * Consumes bytes. If tokens are insufficient, pauses execution until enough tokens refill.
   */
  async acquire(bytes: number): Promise<void> {
    if (this.bytesPerSecond <= 0) {
      return; // Unlimited speed
    }

    this.refill();

    if (this.tokens >= bytes) {
      this.tokens -= bytes;
      return;
    }

    // Need to wait until enough tokens are refilled
    const deficit = bytes - this.tokens;
    const waitMs = Math.ceil((deficit / this.bytesPerSecond) * 1000);

    await new Promise<void>((resolve) => setTimeout(resolve, Math.max(waitMs, 10)));
    this.refill();
    this.tokens = Math.max(0, this.tokens - bytes);
  }
}
