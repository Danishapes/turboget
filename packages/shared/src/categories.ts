export interface FileCategory {
  id: string;
  name: string;
  extensions: string[];
  /** Created by the user (Opciones > Categorías). */
  custom?: boolean;
  /** Custom categories: subfolder of the download folder, or an absolute folder. Empty = its name. */
  folder?: string;
}

/** Same grouping classic download managers use in their left tree. */
export const FILE_CATEGORIES: FileCategory[] = [
  {
    id: 'compressed',
    name: 'Comprimidos',
    extensions: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso', 'cab', 'arj', 'lzh', 'ace', 'z', 'sit', 'dmg'],
  },
  {
    id: 'documents',
    name: 'Documentos',
    extensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'epub', 'rtf', 'odt', 'ods', 'chm', 'mobi'],
  },
  {
    id: 'music',
    name: 'Música',
    extensions: ['mp3', 'flac', 'wav', 'aac', 'ogg', 'm4a', 'wma', 'mid', 'midi', 'opus', 'aif', 'aiff', 'ra'],
  },
  {
    id: 'programs',
    name: 'Programas',
    extensions: ['exe', 'msi', 'apk', 'deb', 'rpm', 'appimage', 'bat', 'sh', 'jar', 'msix', 'appx'],
  },
  {
    id: 'video',
    name: 'Vídeo',
    extensions: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'flv', 'wmv', 'ts', 'm4v', 'mpg', 'mpeg', '3gp', 'vob', 'm3u8', 'mpd'],
  },
];

export const OTHER_CATEGORY: FileCategory = { id: 'other', name: 'Otros', extensions: [] };

let customCategories: FileCategory[] = [];

/**
 * Categories the user made. They are checked before the built-in ones, so "Libros: pdf, epub"
 * takes PDFs out of Documentos. Each process (app, window) sets them from the settings.
 */
export function setCustomCategories(list: Array<Omit<FileCategory, 'custom'>>): void {
  customCategories = list
    .filter((c) => c.id && c.name.trim())
    .map((c) => ({
      ...c,
      custom: true,
      extensions: c.extensions.map((e) => e.trim().replace(/^\./, '').toLowerCase()).filter(Boolean),
    }));
}

/** Custom categories first, then the built-in ones (without "Otros"). */
export function allCategories(): FileCategory[] {
  return [...customCategories, ...FILE_CATEGORIES];
}

export function categoryOf(filename: string): FileCategory {
  const dot = filename.lastIndexOf('.');
  const ext = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : '';
  return allCategories().find((c) => c.extensions.includes(ext)) ?? OTHER_CATEGORY;
}

/** True when a URL's path looks like a downloadable file (used by the clipboard monitor). */
export function looksLikeDownloadUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (!/^(https?|ftp):$/.test(u.protocol)) return false;
    const name = u.pathname.split('/').pop() ?? '';
    const dot = name.lastIndexOf('.');
    if (dot < 0) return false;
    const ext = name.slice(dot + 1).toLowerCase();
    return allCategories().some((c) => c.extensions.includes(ext));
  } catch {
    return false;
  }
}
