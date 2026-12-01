/**
 * DRM Detector for TurboGet
 * Strictly identifies proprietary Digital Rights Management (Widevine, PlayReady, FairPlay)
 * to refuse downloading DRM-encumbered streams and alert the user.
 */

export interface DrmCheckResult {
  isDrm: boolean;
  system?: 'Widevine' | 'PlayReady' | 'FairPlay' | 'ClearKey' | 'Unknown';
  keyMethod?: string;
  reason?: string;
}

export class DrmDetector {
  // Known DRM System UUIDs
  private static readonly WIDEVINE_UUID = 'edef8ba9-79d6-4ace-a3c8-27dcd51d21ed';
  private static readonly PLAYREADY_UUID = '9a04f079-9840-4286-ab92-e65be0885f95';
  private static readonly FAIRPLAY_UUID = '94ce86fb-07ff-4f43-adb8-93d2fa968ca2';
  private static readonly CLEARKEY_UUID = '1077efec-c0b2-4d02-ace3-3c1e52e2fb4b';

  /**
   * Scans an HLS playlist (.m3u8 text) for DRM encryption tags.
   */
  public static checkHls(m3u8Content: string): DrmCheckResult {
    const lines = m3u8Content.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.startsWith('#EXT-X-KEY:')) {
        const methodMatch = line.match(/METHOD=([^,]+)/i);
        const method = methodMatch ? methodMatch[1].toUpperCase() : 'UNKNOWN';

        if (method === 'NONE') {
          continue;
        }

        // Check for FairPlay / Widevine / SAMPLE-AES
        if (
          method.includes('SAMPLE-AES') ||
          method.includes('SAMPLE-AES-CTR') ||
          line.toLowerCase().includes('com.apple.streamingkeydelivery') ||
          line.toLowerCase().includes('com.widevine')
        ) {
          const system = line.toLowerCase().includes('com.apple')
            ? 'FairPlay'
            : line.toLowerCase().includes('widevine')
            ? 'Widevine'
            : 'Unknown';

          return {
            isDrm: true,
            system,
            keyMethod: method,
            reason: `Stream protegido por DRM (${system || method}). TurboGet no elude sistemas DRM.`,
          };
        }

        // Basic AES-128 is standard token-based encryption (not DRM), but flag if proprietary key URI
        if (method === 'AES-128') {
          if (line.toLowerCase().includes('license') || line.toLowerCase().includes('drm')) {
            return {
              isDrm: true,
              system: 'Unknown',
              keyMethod: 'AES-128 (DRM License)',
              reason: 'Stream protegido por servidor de licencias DRM.',
            };
          }
        }
      }
    }

    return { isDrm: false };
  }

  /**
   * Scans an MPEG-DASH manifest (.mpd XML) for ContentProtection DRM tags.
   */
  public static checkDash(mpdContent: string): DrmCheckResult {
    const lower = mpdContent.toLowerCase();

    if (lower.includes(this.WIDEVINE_UUID)) {
      return {
        isDrm: true,
        system: 'Widevine',
        reason: 'Manifiesto MPEG-DASH protegido con Google Widevine Modular DRM.',
      };
    }

    if (lower.includes(this.PLAYREADY_UUID)) {
      return {
        isDrm: true,
        system: 'PlayReady',
        reason: 'Manifiesto MPEG-DASH protegido con Microsoft PlayReady DRM.',
      };
    }

    if (lower.includes(this.FAIRPLAY_UUID)) {
      return {
        isDrm: true,
        system: 'FairPlay',
        reason: 'Manifiesto MPEG-DASH protegido con Apple FairPlay DRM.',
      };
    }

    // Generic ContentProtection tag without clearkey
    if (lower.includes('<contentprotection') && !lower.includes(this.CLEARKEY_UUID)) {
      return {
        isDrm: true,
        system: 'Unknown',
        reason: 'Manifiesto MPEG-DASH contiene esquemas propietarios de ContentProtection.',
      };
    }

    return { isDrm: false };
  }
}
