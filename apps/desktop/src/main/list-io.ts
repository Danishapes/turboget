import * as fs from 'node:fs';
import * as path from 'node:path';
import { BrowserWindow, dialog, ipcMain } from 'electron';
import { formatDownloadList, parseDownloadList } from './list-formats.ts';
import type { ExportItem, ListEntry, ListFormat } from './list-formats.ts';
import type { DownloadItem } from '@turboget/shared';

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

export interface ListIoOptions {
  downloads: () => DownloadItem[];
  appVersion: string;
  log: (msg: string) => void;
}

/** A download as written to an exported list (folder, not the full file path). */
export function toExportItem(d: DownloadItem): ExportItem {
  return {
    url: d.url,
    filename: d.filename || undefined,
    savePath: d.savePath ? path.dirname(d.savePath) : undefined,
    description: d.description,
    mirrors: d.mirrors?.length ? d.mirrors : undefined,
    hashExpected: d.hashExpected,
    hashAlgorithm: d.hashAlgorithm,
    status: d.status,
    totalBytes: d.totalBytes || undefined,
  };
}

export type ImportResult = { ok: true; entries: ListEntry[]; fileName: string } | { ok: false; error?: string };

/** Archivo > Exportar lista / Importar lista, and reading lists dropped on the window. */
export function setupListIo(opts: ListIoOptions): void {
  ipcMain.handle('turboget:export-list', async (e, ids?: string[]) => {
    // The given ids (selected rows), or the whole list.
    const items = opts
      .downloads()
      .filter((d) => !ids?.length || ids.includes(d.id))
      .map(toExportItem);
    if (!items.length) return { ok: false, error: 'No hay descargas para exportar' };
    const win = BrowserWindow.fromWebContents(e.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: 'Exportar lista de descargas',
      defaultPath: 'descargas-turboget.json',
      filters: [
        { name: 'Lista de TurboGet (nombres, carpetas, hash y espejos)', extensions: ['json'] },
        { name: 'Solo los enlaces (texto)', extensions: ['txt'] },
        { name: 'Formato EF2 (otros gestores de descargas)', extensions: ['ef2'] },
      ],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) return { ok: false };
    const ext = path.extname(res.filePath).slice(1).toLowerCase();
    const format: ListFormat = ext === 'txt' || ext === 'ef2' ? ext : 'json';
    try {
      fs.writeFileSync(res.filePath, formatDownloadList(items, format, opts.appVersion), 'utf-8');
      opts.log(`Lista exportada (${items.length}): ${res.filePath}`);
      return { ok: true, count: items.length, path: res.filePath };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  });

  ipcMain.handle('turboget:import-list', async (e): Promise<ImportResult> => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const openOpts: Electron.OpenDialogOptions = {
      title: 'Importar lista de descargas',
      properties: ['openFile'],
      filters: [
        { name: 'Listas de descargas', extensions: ['json', 'ef2', 'txt'] },
        { name: 'Todos los archivos', extensions: ['*'] },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, openOpts) : await dialog.showOpenDialog(openOpts);
    const file = res.filePaths[0];
    if (res.canceled || !file) return { ok: false };
    try {
      if (fs.statSync(file).size > MAX_IMPORT_BYTES) return { ok: false, error: 'El archivo es demasiado grande para ser una lista' };
      const entries = parseDownloadList(fs.readFileSync(file, 'utf-8'), file);
      if (!entries.length) return { ok: false, error: 'El archivo no contiene ninguna dirección de descarga' };
      return { ok: true, entries, fileName: path.basename(file) };
    } catch (err) {
      return { ok: false, error: `No se pudo leer la lista: ${(err as Error).message}` };
    }
  });

  // Text or a list file dropped on the window (the page reads the file, this parses it).
  ipcMain.handle('turboget:parse-list', (_e, text: string, fileName?: string) => {
    try {
      return parseDownloadList(String(text ?? '').slice(0, MAX_IMPORT_BYTES), fileName ?? '');
    } catch {
      return [];
    }
  });
}
