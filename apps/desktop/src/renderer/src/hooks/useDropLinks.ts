import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { ListEntry } from '../../../preload/index';

const LIST_FILE = /\.(txt|ef2|json|lst)$/i;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Links dropped on the window: text or links from a browser, or list files from the file explorer. */
export interface DroppedLinks {
  entries: ListEntry[];
  /** "lista.ef2", or a description when the links were dragged from a page. */
  source: string;
}

const editable = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;

function hasDroppable(e: DragEvent): boolean {
  const types = Array.from(e.dataTransfer?.types ?? []);
  return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/plain');
}

async function readDrop(dt: DataTransfer): Promise<DroppedLinks | null> {
  const files = Array.from(dt.files ?? []).filter((f) => LIST_FILE.test(f.name) && f.size <= MAX_FILE_BYTES);
  if (files.length) {
    const entries: ListEntry[] = [];
    for (const f of files) entries.push(...(await api.parseList(await f.text(), f.name)));
    return { entries, source: files.length === 1 ? files[0].name : `${files.length} archivos` };
  }
  // A link dragged from a browser brings text/uri-list; selected text brings text/plain.
  const text = dt.getData('text/uri-list') || dt.getData('text/plain');
  if (!text) return null;
  return { entries: await api.parseList(text), source: 'los enlaces arrastrados' };
}

/**
 * Lets the main window take links dropped on it. Returns whether something is being dragged over
 * (to show the overlay). `blocked` stops it while a dialog is open.
 */
export function useDropLinks(onDrop: (links: DroppedLinks) => void, blocked: () => boolean): boolean {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const cb = useRef(onDrop);
  cb.current = onDrop;
  const isBlocked = useRef(blocked);
  isBlocked.current = blocked;

  useEffect(() => {
    const enter = (e: DragEvent) => {
      if (!hasDroppable(e) || isBlocked.current()) return;
      e.preventDefault();
      depth.current++;
      setOver(true);
    };
    const overFn = (e: DragEvent) => {
      if (!hasDroppable(e)) return;
      if (isBlocked.current()) {
        // A dialog is open: text may still be dropped into its fields, nothing else.
        if (editable(e.target)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
        return;
      }
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = () => {
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    };
    const drop = (e: DragEvent) => {
      depth.current = 0;
      setOver(false);
      if (!e.dataTransfer) return;
      if (isBlocked.current()) {
        if (!editable(e.target)) e.preventDefault(); // never navigate the window to the dropped item
        return;
      }
      e.preventDefault();
      void readDrop(e.dataTransfer).then((links) => {
        if (links && links.entries.length) cb.current(links);
      });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', overFn);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  return over;
}
