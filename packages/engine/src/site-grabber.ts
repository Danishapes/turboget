import { EventEmitter } from 'node:events';
import * as path from 'node:path';
import { sanitizeFilename } from '@turboget/shared';

export interface GrabberOptions {
  startUrl: string;
  maxDepth?: number;          // 0 = only startUrl, 1 = direct links, etc.
  sameDomainOnly?: boolean;   // default true
  extensionFilters?: string[]; // e.g. ['.pdf', '.zip', '.mp4'] (empty = all)
  urlPattern?: RegExp;        // optional custom regex
  maxFiles?: number;          // max files to discover
  headers?: Record<string, string>;
}

export interface DiscoveredFile {
  url: string;
  filename: string;
  extension: string;
  depth: number;
}

export class SiteGrabber extends EventEmitter {
  public readonly options: GrabberOptions;
  private visitedUrls = new Set<string>();
  private discoveredFiles = new Map<string, DiscoveredFile>();
  private isCanceled = false;
  private startDomain: string;

  constructor(options: GrabberOptions) {
    super();
    this.options = {
      maxDepth: 1,
      sameDomainOnly: true,
      extensionFilters: [],
      maxFiles: 500,
      ...options,
    };

    try {
      this.startDomain = new URL(this.options.startUrl).hostname;
    } catch {
      this.startDomain = '';
    }
  }

  public cancel(): void {
    this.isCanceled = true;
  }

  /**
   * Starts crawling from startUrl recursively up to maxDepth.
   */
  public async crawl(): Promise<DiscoveredFile[]> {
    this.isCanceled = false;
    this.visitedUrls.clear();
    this.discoveredFiles.clear();

    await this.crawlUrl(this.options.startUrl, 0);

    const result = Array.from(this.discoveredFiles.values());
    this.emit('done', {
      totalFilesFound: result.length,
      visitedPagesCount: this.visitedUrls.size,
    });
    return result;
  }

  private async crawlUrl(currentUrl: string, currentDepth: number): Promise<void> {
    if (this.isCanceled) return;
    if (this.visitedUrls.has(currentUrl)) return;
    if (currentDepth > (this.options.maxDepth ?? 1)) return;
    if (this.discoveredFiles.size >= (this.options.maxFiles ?? 500)) return;

    this.visitedUrls.add(currentUrl);

    try {
      const res = await fetch(currentUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) TurboGet/1.0 Spider',
          ...this.options.headers,
        },
      });

      if (!res.ok) return;

      const contentType = res.headers.get('content-type') || '';

      // If URL directly points to a downloadable file matching filters
      if (!contentType.includes('text/html')) {
        this.checkAndAddFile(currentUrl, currentDepth);
        return;
      }

      const html = await res.text();
      const extractedLinks = this.extractLinksFromHtml(html, currentUrl);

      this.emit('page_crawled', {
        url: currentUrl,
        depth: currentDepth,
        foundLinksCount: extractedLinks.length,
      });

      // Filter between downloadable files and subpages
      const subpagesToCrawl: string[] = [];

      for (const link of extractedLinks) {
        if (this.isCanceled) break;

        const isDownloadable = this.checkAndAddFile(link, currentDepth + 1);
        if (!isDownloadable && currentDepth < (this.options.maxDepth ?? 1)) {
          // Check domain constraint for subpage crawl
          try {
            const linkDomain = new URL(link).hostname;
            if (!this.options.sameDomainOnly || linkDomain === this.startDomain) {
              if (!this.visitedUrls.has(link)) {
                subpagesToCrawl.push(link);
              }
            }
          } catch {}
        }
      }

      // Crawl next level subpages
      for (const nextUrl of subpagesToCrawl) {
        if (this.isCanceled) break;
        if (this.discoveredFiles.size >= (this.options.maxFiles ?? 500)) break;
        await this.crawlUrl(nextUrl, currentDepth + 1);
      }
    } catch {
      // Network/parse error, skip
    }
  }

  /**
   * Extracts links from href, src attributes.
   */
  public extractLinksFromHtml(html: string, baseUrl: string): string[] {
    const links = new Set<string>();
    const linkRegex = /(?:href|src)=["']([^"']+)["']/gi;
    let match: RegExpExecArray | null;

    while ((match = linkRegex.exec(html)) !== null) {
      const raw = match[1].trim();
      if (!raw || raw.startsWith('#') || raw.startsWith('javascript:') || raw.startsWith('mailto:')) {
        continue;
      }

      try {
        const resolved = new URL(raw, baseUrl).toString();
        // Remove hash fragment
        const parsed = new URL(resolved);
        parsed.hash = '';
        links.add(parsed.toString());
      } catch {}
    }

    return Array.from(links);
  }

  private checkAndAddFile(url: string, depth: number): boolean {
    let pathname = '';
    try {
      pathname = new URL(url).pathname;
    } catch {
      return false;
    }

    const ext = path.extname(pathname).toLowerCase();
    if (!ext || ext === '.html' || ext === '.htm' || ext === '.php' || ext === '.asp') {
      return false;
    }

    // Check extension filters
    if (this.options.extensionFilters && this.options.extensionFilters.length > 0) {
      const matchExt = this.options.extensionFilters.some((f) => {
        const normalized = f.startsWith('.') ? f.toLowerCase() : `.${f.toLowerCase()}`;
        return ext === normalized;
      });
      if (!matchExt) return false;
    }

    // Check custom URL regex pattern
    if (this.options.urlPattern && !this.options.urlPattern.test(url)) {
      return false;
    }

    if (!this.discoveredFiles.has(url)) {
      const rawName = path.basename(pathname) || `file-${Date.now()}${ext}`;
      const safeName = sanitizeFilename(rawName);

      const entry: DiscoveredFile = {
        url,
        filename: safeName,
        extension: ext,
        depth,
      };

      this.discoveredFiles.set(url, entry);
      this.emit('file_found', entry);
      return true;
    }

    return true;
  }
}
