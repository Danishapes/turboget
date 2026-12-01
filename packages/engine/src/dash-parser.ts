import { DrmDetector, type DrmCheckResult } from './drm-detector.ts';

export interface DashRepresentation {
  id: string;
  bandwidth: number;
  width?: number;
  height?: number;
  mimeType: string;
  codecs?: string;
  mediaTemplate?: string;
  initializationTemplate?: string;
  startNumber: number;
}

export interface DashParseResult {
  isDash: boolean;
  videoRepresentations: DashRepresentation[];
  audioRepresentations: DashRepresentation[];
  drm?: DrmCheckResult;
}

export class DashParser {
  /**
   * Lightweight XML regex parser for MPEG-DASH manifests.
   */
  public static parse(mpdContent: string, baseUrl: string): DashParseResult {
    // 1. DRM Validation
    const drm = DrmDetector.checkDash(mpdContent);
    if (drm.isDrm) {
      return { isDash: true, videoRepresentations: [], audioRepresentations: [], drm };
    }

    const videoRepresentations: DashRepresentation[] = [];
    const audioRepresentations: DashRepresentation[] = [];

    // Find AdaptationSets
    const adaptationSetRegex = /<AdaptationSet([\s\S]*?)<\/AdaptationSet>/gi;
    let adaptMatch: RegExpExecArray | null;

    while ((adaptMatch = adaptationSetRegex.exec(mpdContent)) !== null) {
      const adaptBlock = adaptMatch[1];
      const contentTypeMatch = adaptBlock.match(/contentType="([^"]+)"/i);
      const mimeTypeMatch = adaptBlock.match(/mimeType="([^"]+)"/i);
      const contentType = contentTypeMatch ? contentTypeMatch[1].toLowerCase() : '';
      const mimeType = mimeTypeMatch ? mimeTypeMatch[1].toLowerCase() : '';

      const isVideo = contentType === 'video' || mimeType.startsWith('video');
      const isAudio = contentType === 'audio' || mimeType.startsWith('audio');

      // SegmentTemplate at AdaptationSet level if present
      const segTemplateMatch = adaptBlock.match(/<SegmentTemplate([\s\S]*?)\/?>/i);
      let mediaTemplate = '';
      let initTemplate = '';
      let startNumber = 1;

      if (segTemplateMatch) {
        const mediaMatch = segTemplateMatch[1].match(/media="([^"]+)"/i);
        const initMatch = segTemplateMatch[1].match(/initialization="([^"]+)"/i);
        const startMatch = segTemplateMatch[1].match(/startNumber="(\d+)"/i);
        if (mediaMatch) mediaTemplate = mediaMatch[1];
        if (initMatch) initTemplate = initMatch[1];
        if (startMatch) startNumber = parseInt(startMatch[1], 10);
      }

      // Extract Representations inside this AdaptationSet
      const repRegex = /<Representation([\s\S]*?)\/?>/gi;
      let repMatch: RegExpExecArray | null;

      while ((repMatch = repRegex.exec(adaptBlock)) !== null) {
        const repBlock = repMatch[1];
        const idMatch = repBlock.match(/\bid="([^"]+)"/i);
        const bwMatch = repBlock.match(/\bbandwidth="(\d+)"/i);
        const widthMatch = repBlock.match(/\bwidth="(\d+)"/i);
        const heightMatch = repBlock.match(/\bheight="(\d+)"/i);
        const codecsMatch = repBlock.match(/\bcodecs="([^"]+)"/i);

        const id = idMatch ? idMatch[1] : `rep-${Math.random().toString(36).substring(2, 6)}`;
        const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0;
        const width = widthMatch ? parseInt(widthMatch[1], 10) : undefined;
        const height = heightMatch ? parseInt(heightMatch[1], 10) : undefined;
        const codecs = codecsMatch ? codecsMatch[1] : undefined;

        const resolvedMedia = mediaTemplate ? this.resolveUrl(baseUrl, mediaTemplate) : undefined;
        const resolvedInit = initTemplate ? this.resolveUrl(baseUrl, initTemplate) : undefined;

        const entry: DashRepresentation = {
          id,
          bandwidth,
          width,
          height,
          mimeType: isVideo ? 'video/mp4' : 'audio/mp4',
          codecs,
          mediaTemplate: resolvedMedia,
          initializationTemplate: resolvedInit,
          startNumber,
        };

        if (isVideo) videoRepresentations.push(entry);
        else if (isAudio) audioRepresentations.push(entry);
      }
    }

    // Sort descending by bandwidth
    videoRepresentations.sort((a, b) => b.bandwidth - a.bandwidth);
    audioRepresentations.sort((a, b) => b.bandwidth - a.bandwidth);

    return {
      isDash: true,
      videoRepresentations,
      audioRepresentations,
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
