import { DrmDetector, type DrmCheckResult } from './drm-detector.ts';

export interface HlsStreamQuality {
  bandwidth: number;
  width?: number;
  height?: number;
  resolution?: string;
  codecs?: string;
  url: string;
}

export interface HlsSegment {
  index: number;
  durationSeconds: number;
  url: string;
  byteRange?: { length: number; offset?: number };
}

export interface HlsParseResult {
  isMaster: boolean;
  qualities?: HlsStreamQuality[];
  segments?: HlsSegment[];
  totalDurationSeconds?: number;
  drm?: DrmCheckResult;
}

export class HlsParser {
  /**
   * Parses m3u8 playlist text into master qualities or media segments.
   */
  public static parse(m3u8Content: string, baseUrl: string): HlsParseResult {
    // 1. DRM Check
    const drm = DrmDetector.checkHls(m3u8Content);
    if (drm.isDrm) {
      return { isMaster: false, drm };
    }

    const lines = m3u8Content.split('\n').map((l) => l.trim()).filter(Boolean);

    // 2. Check if Master Playlist
    const hasStreamInf = lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'));
    if (hasStreamInf) {
      return this.parseMasterPlaylist(lines, baseUrl);
    }

    // 3. Media Playlist with Segments
    return this.parseMediaPlaylist(lines, baseUrl);
  }

  private static parseMasterPlaylist(lines: string[], baseUrl: string): HlsParseResult {
    const qualities: HlsStreamQuality[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const bandwidthMatch = line.match(/BANDWIDTH=(\d+)/i);
        const resolutionMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
        const codecsMatch = line.match(/CODECS="([^"]+)"/i);

        const bandwidth = bandwidthMatch ? parseInt(bandwidthMatch[1], 10) : 0;
        const width = resolutionMatch ? parseInt(resolutionMatch[1], 10) : undefined;
        const height = resolutionMatch ? parseInt(resolutionMatch[2], 10) : undefined;
        const resolution = width && height ? `${width}x${height}` : undefined;
        const codecs = codecsMatch ? codecsMatch[1] : undefined;

        // Next non-comment line is the stream URL
        let streamUri = '';
        for (let j = i + 1; j < lines.length; j++) {
          if (!lines[j].startsWith('#')) {
            streamUri = lines[j];
            i = j;
            break;
          }
        }

        if (streamUri) {
          const resolvedUrl = this.resolveUrl(baseUrl, streamUri);
          qualities.push({
            bandwidth,
            width,
            height,
            resolution,
            codecs,
            url: resolvedUrl,
          });
        }
      }
    }

    // Sort qualities descending by bandwidth
    qualities.sort((a, b) => b.bandwidth - a.bandwidth);

    return {
      isMaster: true,
      qualities,
    };
  }

  private static parseMediaPlaylist(lines: string[], baseUrl: string): HlsParseResult {
    const segments: HlsSegment[] = [];
    let currentDuration = 0;
    let totalDuration = 0;
    let segmentIndex = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (line.startsWith('#EXTINF:')) {
        const durationMatch = line.match(/#EXTINF:([\d.]+)/i);
        currentDuration = durationMatch ? parseFloat(durationMatch[1]) : 0;
        totalDuration += currentDuration;

        // Find next URI line
        let segmentUri = '';
        for (let j = i + 1; j < lines.length; j++) {
          if (!lines[j].startsWith('#')) {
            segmentUri = lines[j];
            i = j;
            break;
          }
        }

        if (segmentUri) {
          const resolvedUrl = this.resolveUrl(baseUrl, segmentUri);
          segments.push({
            index: segmentIndex++,
            durationSeconds: currentDuration,
            url: resolvedUrl,
          });
        }
      }
    }

    return {
      isMaster: false,
      segments,
      totalDurationSeconds: Math.round(totalDuration),
    };
  }

  public static resolveUrl(base: string, relativeOrAbsolute: string): string {
    try {
      return new URL(relativeOrAbsolute, base).toString();
    } catch {
      return relativeOrAbsolute;
    }
  }
}
