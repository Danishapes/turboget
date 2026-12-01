import { EventEmitter } from 'node:events';

export class MirrorCoordinator extends EventEmitter {
  public readonly allUrls: string[];
  private currentIndex = 0;
  private failedUrls = new Set<string>();

  constructor(primaryUrl: string, mirrors: string[] = []) {
    super();
    // Unique list of URLs preserving primary first
    this.allUrls = Array.from(new Set([primaryUrl, ...mirrors])).filter(Boolean);
  }

  public getActiveUrl(): string {
    return this.allUrls[this.currentIndex] ?? this.allUrls[0];
  }

  public getMirrorIndex(): number {
    return this.currentIndex;
  }

  public getTotalMirrors(): number {
    return this.allUrls.length;
  }

  public hasMoreMirrors(): boolean {
    return this.currentIndex + 1 < this.allUrls.length;
  }

  /**
   * Reports an HTTP error or socket drop on the current mirror and advances to the next mirror.
   */
  public switchToNextMirror(reason?: string): string | null {
    const failed = this.getActiveUrl();
    this.failedUrls.add(failed);

    if (this.hasMoreMirrors()) {
      this.currentIndex++;
      const nextUrl = this.getActiveUrl();
      this.emit('mirror_switched', {
        previousUrl: failed,
        currentUrl: nextUrl,
        mirrorIndex: this.currentIndex,
        totalMirrors: this.allUrls.length,
        reason,
      });
      return nextUrl;
    }

    return null; // All mirrors exhausted
  }

  public reset(): void {
    this.currentIndex = 0;
    this.failedUrls.clear();
  }
}
