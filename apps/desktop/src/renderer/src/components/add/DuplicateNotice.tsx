import React, { useEffect } from 'react';
import { api } from '../../api';

export type DuplicateChoice = 'rename' | 'overwrite';

function joinPath(folder: string, name: string): string {
  const sep = folder.includes('\\') ? '\\' : '/';
  return folder.endsWith(sep) ? folder + name : folder + sep + name;
}

/** "video.mp4" -> "video (1).mp4", the name TurboGet uses when it keeps both files. */
export function renamedExample(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} (1)${name.slice(dot)}` : `${name} (1)`;
}

/**
 * Shown under the file name when a file with that name is already in the folder:
 * keep both (rename the new one) or replace the old one. `value` is null while there is no clash.
 */
export const DuplicateNotice: React.FC<{
  folder: string;
  filename: string;
  value: DuplicateChoice | null;
  onChange: (v: DuplicateChoice | null) => void;
}> = ({ folder, filename, value, onChange }) => {
  const name = filename.trim();

  useEffect(() => {
    if (!folder || !name) {
      onChange(null);
      return;
    }
    let alive = true;
    const t = setTimeout(async () => {
      const exists = await api.fileExists(joinPath(folder, name));
      if (!alive) return;
      if (!exists) onChange(null);
      else if (value === null) onChange((await api.getSettings()).onDuplicate ?? 'rename');
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // value is left out on purpose: a choice made by the user must not trigger a new check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, name]);

  if (value === null) return null;
  return (
    <div className="dup-note">
      <p style={{ marginBottom: 4 }}>Ya hay un archivo llamado «{name}» en esa carpeta.</p>
      <label className="check">
        <input type="radio" name="dup-choice" checked={value === 'rename'} onChange={() => onChange('rename')} />
        Guardar con otro nombre («{renamedExample(name)}»)
      </label>
      <label className="check">
        <input type="radio" name="dup-choice" checked={value === 'overwrite'} onChange={() => onChange('overwrite')} />
        Reemplazar el archivo existente
      </label>
    </div>
  );
};
