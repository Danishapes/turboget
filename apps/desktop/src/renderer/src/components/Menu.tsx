import React, { useEffect, useRef, useState } from 'react';

export type MenuEntry =
  | { separator: true }
  | { label: string; shortcut?: string; disabled?: boolean; onClick: () => void };

export interface MenuDef {
  label: string;
  entries: MenuEntry[];
}

const EntryList: React.FC<{ entries: MenuEntry[]; onPick: () => void }> = ({ entries, onPick }) => (
  <>
    {entries.map((e, i) =>
      'separator' in e ? (
        <div key={i} className="menu-sep" />
      ) : (
        <div
          key={i}
          className={`menu-entry${e.disabled ? ' disabled' : ''}`}
          onClick={() => {
            if (e.disabled) return;
            onPick();
            e.onClick();
          }}
        >
          <span>{e.label}</span>
          <span className="shortcut">{e.shortcut}</span>
        </div>
      )
    )}
  </>
);

export const MenuBar: React.FC<{ menus: MenuDef[] }> = ({ menus }) => {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openIdx === null) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpenIdx(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [openIdx]);

  return (
    <div className="menubar" ref={ref}>
      {menus.map((m, i) => (
        <div
          key={m.label}
          className={`menu-item${openIdx === i ? ' open' : ''}`}
          onMouseDown={() => setOpenIdx(openIdx === i ? null : i)}
          onMouseEnter={() => openIdx !== null && setOpenIdx(i)}
        >
          {m.label}
          {openIdx === i && (
            <div className="menu-dropdown" onMouseDown={(e) => e.stopPropagation()}>
              <EntryList entries={m.entries} onPick={() => setOpenIdx(null)} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

export const ContextMenu: React.FC<{ x: number; y: number; entries: MenuEntry[]; onClose: () => void }> = ({
  x,
  y,
  entries,
  onClose,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useEffect(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (rect) {
      setPos({
        left: Math.max(0, Math.min(x, window.innerWidth - rect.width - 4)),
        top: Math.max(0, Math.min(y, window.innerHeight - rect.height - 4)),
      });
    }
    const close = (e: Event) => {
      if (e instanceof MouseEvent && ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', onClose);
    window.addEventListener('wheel', onClose, { passive: true });
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('wheel', onClose);
    };
  }, [x, y, onClose]);

  return (
    <div className="ctx-menu" ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()}>
      <EntryList entries={entries} onPick={onClose} />
    </div>
  );
};
