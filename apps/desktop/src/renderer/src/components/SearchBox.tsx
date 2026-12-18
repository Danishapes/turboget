import React, { useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';
import type { DownloadItem } from '@turboget/shared';

/** True when every word of the query appears in the name, address or description. */
export function matchesSearch(d: DownloadItem, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${d.filename}\n${d.url}\n${d.description ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Toolbar search: Ctrl+F focuses it, Esc clears it. */
export const SearchBox: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !document.querySelector('.modal-backdrop')) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="search-box" title="Buscar por nombre, dirección o descripción (Ctrl+F)">
      <Search size={14} className="search-icon" />
      <input
        ref={input}
        value={value}
        placeholder="Buscar descargas"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onChange('');
            input.current?.blur();
          }
        }}
      />
      {value && (
        <button className="search-clear" onClick={() => onChange('')} aria-label="Borrar búsqueda">
          <X size={13} />
        </button>
      )}
    </div>
  );
};
