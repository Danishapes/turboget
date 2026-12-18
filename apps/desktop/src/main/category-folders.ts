import * as path from 'node:path';
import { categoryOf, sanitizeFilename } from '@turboget/shared';

/** Downloads are saved into one folder per category under the main download folder. */
export const CATEGORY_FOLDERS: Record<string, string> = {
  compressed: 'Compressed',
  documents: 'Documents',
  music: 'Music',
  programs: 'Programs',
  video: 'Video',
};

/** A category made in Opciones > Categorías, as stored in settings.json. */
export interface CustomCategorySetting {
  id: string;
  name: string;
  extensions: string[];
  /** Absolute folder, a subfolder of the download folder, or empty for one named like the category. */
  folder?: string;
}

/**
 * Folder for a file: its category's folder inside the download folder. A custom category
 * may point anywhere (absolute path) or to a subfolder of its own name.
 */
export function folderForFile(saveDirectory: string, useCategoryFolders: boolean, filename: string | undefined): string {
  if (!filename) return saveDirectory;
  const cat = categoryOf(filename);
  if (cat.custom) {
    const folder = (cat.folder ?? '').trim();
    if (folder && path.isAbsolute(folder)) return folder;
    if (!useCategoryFolders && !folder) return saveDirectory;
    return path.join(saveDirectory, folder || sanitizeFilename(cat.name));
  }
  if (!useCategoryFolders) return saveDirectory;
  const sub = CATEGORY_FOLDERS[cat.id];
  return sub ? path.join(saveDirectory, sub) : saveDirectory;
}
