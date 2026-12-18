import React, { useState } from 'react';
import { FILE_CATEGORIES } from '@turboget/shared';
import { api } from '../../api';
import type { CustomCategory } from '../../../../preload/index';

const splitExtensions = (text: string) =>
  text
    .split(/[\s,;]+/)
    .map((e) => e.trim().replace(/^\*?\./, '').toLowerCase())
    .filter(Boolean);

/** Opciones > Categorías: the user's own file types, each with its own folder. */
export const CategoriesTab: React.FC<{ value: CustomCategory[]; onChange: (v: CustomCategory[]) => void }> = ({ value, onChange }) => {
  // The extensions are edited as free text ("pdf, epub") and kept parsed in the settings.
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(value.map((c) => [c.id, c.extensions.join(', ')]))
  );

  const update = (id: string, patch: Partial<CustomCategory>) => onChange(value.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const add = () => {
    const id = `custom-${Date.now().toString(36)}`;
    setTexts((t) => ({ ...t, [id]: '' }));
    onChange([...value, { id, name: '', extensions: [], folder: '' }]);
  };

  const browse = async (c: CustomCategory) => {
    const dir = await api.selectDirectory(c.folder || undefined);
    if (dir) update(c.id, { folder: dir });
  };

  // Which built-in category each extension leaves (shown so the user knows what changes).
  const builtInOf = (ext: string) => FILE_CATEGORIES.find((b) => b.extensions.includes(ext))?.name;
  const moved = value.flatMap((c) =>
    c.extensions.map((e) => ({ e, from: builtInOf(e) })).filter((x) => x.from).map((x) => `.${x.e} (${x.from} → ${c.name || 'sin nombre'})`)
  );

  return (
    <>
      <p className="hint" style={{ marginBottom: 8 }}>
        Crea tus propios tipos de archivo. Aparecen en el panel izquierdo y cada uno se guarda en su carpeta: escribe una
        ruta completa, el nombre de una subcarpeta de la carpeta de descargas, o déjala vacía para usar el nombre de la categoría.
      </p>
      <table className="edit-table">
        <thead>
          <tr>
            <th style={{ width: '24%' }}>Nombre</th>
            <th style={{ width: '30%' }}>Extensiones</th>
            <th>Carpeta</th>
            <th style={{ width: 28 }} />
          </tr>
        </thead>
        <tbody>
          {value.length === 0 && (
            <tr><td colSpan={4} className="empty">Todavía no hay categorías propias.</td></tr>
          )}
          {value.map((c) => (
            <tr key={c.id}>
              <td><input className="field" value={c.name} placeholder="Libros" onChange={(e) => update(c.id, { name: e.target.value })} /></td>
              <td>
                <input
                  className="field"
                  value={texts[c.id] ?? c.extensions.join(', ')}
                  placeholder="pdf, epub, mobi"
                  onChange={(e) => {
                    setTexts((t) => ({ ...t, [c.id]: e.target.value }));
                    update(c.id, { extensions: splitExtensions(e.target.value) });
                  }}
                />
              </td>
              <td>
                <div style={{ display: 'flex', gap: 2 }}>
                  <input className="field" value={c.folder ?? ''} placeholder={c.name || 'Nombre de la categoría'} onChange={(e) => update(c.id, { folder: e.target.value })} />
                  <button className="btn" style={{ minWidth: 28, padding: '1px 6px' }} title="Examinar" onClick={() => void browse(c)}>...</button>
                </div>
              </td>
              <td>
                <button className="row-del" title="Quitar categoría" onClick={() => onChange(value.filter((x) => x.id !== c.id))}>✕</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn" onClick={add}>Añadir categoría</button>
      {moved.length > 0 && (
        <p className="hint" style={{ marginTop: 8 }}>Estas extensiones dejarán su categoría normal: {moved.join(', ')}.</p>
      )}
      <p className="hint" style={{ marginTop: 6 }}>Las categorías sin nombre o sin extensiones no se guardan.</p>
    </>
  );
};
