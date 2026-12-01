import React, { useMemo, useRef, useState } from 'react';
import type { DownloadItem } from '@turboget/shared';
import { categoryOf } from '@turboget/shared';
import { FileArchive, FileText, Music2, AppWindow, Film, File as FileIcon, ListOrdered, AlertTriangle } from 'lucide-react';
import { formatBytes, formatDate, formatEta, formatSpeed, percentOf, statusLabel } from '../utils/formatters';

type ColKey = 'name' | 'queue' | 'size' | 'status' | 'eta' | 'speed' | 'date' | 'desc';

interface Col {
  key: ColKey;
  label: string;
  width: number;
  align?: 'right';
}

const DEFAULT_COLS: Col[] = [
  { key: 'name', label: 'Nombre', width: 280 },
  { key: 'queue', label: 'Q', width: 34 },
  { key: 'size', label: 'Tamaño', width: 90, align: 'right' },
  { key: 'status', label: 'Estado', width: 130 },
  { key: 'eta', label: 'Tiempo restante', width: 110 },
  { key: 'speed', label: 'Velocidad', width: 100, align: 'right' },
  { key: 'date', label: 'Última conexión', width: 160 },
  { key: 'desc', label: 'Descripción', width: 220 },
];

function loadCols(): Col[] {
  try {
    const saved = JSON.parse(localStorage.getItem('tg-cols') || '{}') as Record<string, number>;
    return DEFAULT_COLS.map((c) => ({ ...c, width: saved[c.key] ?? c.width }));
  } catch {
    return DEFAULT_COLS;
  }
}

const iconFor = (name: string) => {
  switch (categoryOf(name).id) {
    case 'compressed': return <FileArchive size={16} color="#c58a1a" />;
    case 'documents': return <FileText size={16} color="#2b6cb0" />;
    case 'music': return <Music2 size={16} color="#a0399f" />;
    case 'programs': return <AppWindow size={16} color="#2c7a7b" />;
    case 'video': return <Film size={16} color="#c0392b" />;
    default: return <FileIcon size={16} color="#777" />;
  }
};

const sortValue = (d: DownloadItem, key: ColKey): string | number => {
  switch (key) {
    case 'name': return d.filename.toLowerCase();
    case 'queue': return d.queueId || 'main';
    case 'size': return d.totalBytes;
    case 'status': return percentOf(d);
    case 'eta': return d.etaSeconds ?? 0;
    case 'speed': return d.speedBps ?? 0;
    case 'date': return d.lastTryAt ?? d.createdAt;
    case 'desc': return (d.description ?? '').toLowerCase();
  }
};

interface Props {
  downloads: DownloadItem[];
  selectedIds: Set<string>;
  onSelectionChange: (ids: Set<string>) => void;
  onOpen: (item: DownloadItem) => void;
  onContextMenu: (e: React.MouseEvent, item: DownloadItem | null) => void;
  onDeleteKey: () => void;
}

export const DownloadGrid: React.FC<Props> = ({
  downloads, selectedIds, onSelectionChange, onOpen, onContextMenu, onDeleteKey,
}) => {
  const [cols, setCols] = useState<Col[]>(loadCols);
  const [sort, setSort] = useState<{ key: ColKey | null; dir: 1 | -1 }>({ key: null, dir: 1 });
  const anchor = useRef<string | null>(null);

  const rows = useMemo(() => {
    const list = [...downloads];
    if (sort.key) {
      const k = sort.key;
      list.sort((a, b) => {
        const va = sortValue(a, k), vb = sortValue(b, k);
        return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
      });
    } else {
      list.sort((a, b) => a.createdAt - b.createdAt);
    }
    return list;
  }, [downloads, sort]);

  const startResize = (e: React.MouseEvent, key: ColKey) => {
    e.stopPropagation();
    const startX = e.clientX;
    const startW = cols.find((c) => c.key === key)!.width;
    const move = (ev: MouseEvent) => {
      const w = Math.max(24, startW + ev.clientX - startX);
      setCols((prev) => prev.map((c) => (c.key === key ? { ...c, width: w } : c)));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setCols((prev) => {
        try { localStorage.setItem('tg-cols', JSON.stringify(Object.fromEntries(prev.map((c) => [c.key, c.width])))); } catch { /* ignore */ }
        return prev;
      });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const handleRowClick = (e: React.MouseEvent, item: DownloadItem) => {
    if (e.shiftKey && anchor.current) {
      const a = rows.findIndex((r) => r.id === anchor.current);
      const b = rows.findIndex((r) => r.id === item.id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      const next = new Set(e.ctrlKey ? selectedIds : []);
      rows.slice(lo, hi + 1).forEach((r) => next.add(r.id));
      onSelectionChange(next);
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedIds);
      if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
      anchor.current = item.id;
      onSelectionChange(next);
    } else {
      anchor.current = item.id;
      onSelectionChange(new Set([item.id]));
    }
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onSelectionChange(new Set(rows.map((r) => r.id)));
    } else if (e.key === 'Delete') {
      onDeleteKey();
    } else if (e.key === 'Enter') {
      const first = rows.find((r) => selectedIds.has(r.id));
      if (first) onOpen(first);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const idx = rows.findIndex((r) => selectedIds.has(r.id));
      const next = rows[Math.max(0, Math.min(rows.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) {
        anchor.current = next.id;
        onSelectionChange(new Set([next.id]));
      }
    }
  };

  const cell = (d: DownloadItem, key: ColKey): React.ReactNode => {
    switch (key) {
      case 'name':
        return (<>{iconFor(d.filename)}<span title={d.savePath}>{d.filename}</span></>);
      case 'queue':
        return (d.queueId && d.queueId !== 'main') ? <ListOrdered size={14} color="#7a4fb5" /> : null;
      case 'size':
        return d.totalBytes > 0 ? formatBytes(d.totalBytes) : '';
      case 'status': {
        if (d.status === 'downloading' || (d.status === 'paused' && d.downloadedBytes > 0 && d.totalBytes > 0)) {
          return (
            <div className="status-progress" title={d.errorMessage}>
              <div className="fill" style={{ width: percentOf(d) + '%', opacity: d.status === 'paused' ? 0.45 : 1 }} />
              <div className="label">{statusLabel(d)}</div>
            </div>
          );
        }
        if (d.status === 'error') {
          return (
            <span style={{ color: 'var(--status-error)' }} title={d.errorMessage}>
              <AlertTriangle size={12} style={{ verticalAlign: -2 }} /> Error{d.errorMessage ? ': ' + d.errorMessage : ''}
            </span>
          );
        }
        return statusLabel(d);
      }
      case 'eta':
        return d.status === 'downloading' ? formatEta(d.etaSeconds ?? 0) : '';
      case 'speed':
        return d.status === 'downloading' ? formatSpeed(d.speedBps ?? 0) : '';
      case 'date':
        return formatDate(d.lastTryAt ?? d.createdAt);
      case 'desc':
        return d.description ?? '';
    }
  };

  return (
    <div
      className="grid-wrap"
      tabIndex={0}
      onKeyDown={handleKey}
      onContextMenu={(e) => { e.preventDefault(); onContextMenu(e, null); }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onSelectionChange(new Set()); }}
    >
      <div className="grid-header">
        {cols.map((c) => (
          <div
            key={c.key}
            className="grid-th"
            style={{ width: c.width, textAlign: c.align }}
            onClick={() =>
              setSort((s) =>
                s.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : { key: null, dir: 1 }) : { key: c.key, dir: 1 }
              )
            }
          >
            {c.label}{sort.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
            <span className="resizer" onMouseDown={(e) => startResize(e, c.key)} onClick={(e) => e.stopPropagation()} />
          </div>
        ))}
      </div>
      {rows.length === 0 && (
        <div className="empty-grid">No hay descargas. Pulsa <b>Añadir URL</b> o copia un enlace al portapapeles.</div>
      )}
      {rows.map((d) => (
        <div
          key={d.id}
          className={'grid-row' + (selectedIds.has(d.id) ? ' selected' : '')}
          onMouseDown={(e) => {
            if (e.button === 2 && selectedIds.has(d.id)) return;
            handleRowClick(e, d);
          }}
          onDoubleClick={() => onOpen(d)}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onContextMenu(e, d); }}
        >
          {cols.map((c) => (
            <div key={c.key} className={'grid-td' + (c.align === 'right' ? ' right' : '')} style={{ width: c.width }}>
              {cell(d, c.key)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
};
