const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const ILLEGAL_CHARS = /[<>:"/\\|?*\x00-\x1F]/g;

/**
 * Sanitizes a filename to ensure safe disk storage across Windows, macOS, and Linux.
 * Prevents directory traversal attacks and handles Windows reserved device names.
 */
export function sanitizeFilename(input: string, fallback = 'download'): string {
  if (!input || typeof input !== 'string') {
    return fallback;
  }

  // Trim whitespace and remove path traversal sequences
  let clean = input
    .trim()
    .replace(/^(\.\.(\/|\\|$))+/, '')
    .replace(ILLEGAL_CHARS, '_')
    .replace(/\.+$/, ''); // Windows files cannot end in a dot

  if (WINDOWS_RESERVED_NAMES.test(clean)) {
    clean = `_${clean}`;
  }

  // Ensure maximum filename length (255 chars)
  if (clean.length > 255) {
    const extIndex = clean.lastIndexOf('.');
    if (extIndex > 0 && extIndex > clean.length - 10) {
      const ext = clean.substring(extIndex);
      clean = clean.substring(0, 255 - ext.length) + ext;
    } else {
      clean = clean.substring(0, 255);
    }
  }

  return clean.length > 0 ? clean : fallback;
}
