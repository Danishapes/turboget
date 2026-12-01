import React from 'react';
import type { DownloadItem, DownloadQueue } from '@turboget/shared';
import { FILE_CATEGORIES, OTHER_CATEGORY, categoryOf } from '@turboget/shared';
import { Folder, FolderOpen, DownloadCloud, CheckCircle2, ListOrdered, HardDriveDownload } from 'lucide-react';

export type TreeSelection =
  | { kind: 'all' }
  | { kind: 'category'; id: string }
  | { kind: 'unfinished' }
  | { kind: 'finished' }
  | { kind: 'queue'; id: string };

export function matchesSelection(d: DownloadItem, sel: TreeSelection): boolean {
  switch (sel.kind) {
    case 'all':
      return true;
    case 'category':
      return categoryOf(d.filename).id === sel.id;
    case 'unfinished':
      return d.status !== 'completed';
    case 'finished':
      return d.status === 'completed';
    case 'queue':
      return (d.queueId || 'main') === sel.id;
  }
}

interface Props {
  downloads: DownloadItem[];
  queues: DownloadQueue[];
  selection: TreeSelection;
  onSelect: (s: TreeSelection) => void;
}

const same = (a: TreeSelection, b: TreeSelection) =>
  a.kind === b.kind && ('id' in a ? a.id === (b as { id: string }).id : true);

export const CategoryTree: React.FC<Props> = ({ downloads, queues, selection, onSelect }) => {
  const count = (s: TreeSelection) => downloads.filter((d) => matchesSelection(d, s)).length;

  const Node: React.FC<{ s: TreeSelection; label: string; icon: React.ReactNode; indent?: boolean }> = ({
    s, label, icon, indent,
  }) => (
    <div
      className={`tree-node${indent ? ' tree-indent-1' : ''}${same(selection, s) ? ' selected' : ''}`}
      onClick={() => onSelect(s)}
    >
      {icon}
      <span>{label}</span>
      <span className="count">{count(s) || ''}</span>
    </div>
  );

  return (
    <div className="tree">
      <Node s={{ kind: 'all' }} label="Todas las descargas" icon={<FolderOpen size={15} color="#e0a526" />} />
      {[...FILE_CATEGORIES, OTHER_CATEGORY].map((c) => (
        <Node key={c.id} s={{ kind: 'category', id: c.id }} label={c.name} icon={<Folder size={15} color="#e0a526" />} indent />
      ))}
      <Node s={{ kind: 'unfinished' }} label="Sin terminar" icon={<DownloadCloud size={15} color="#1f78d1" />} />
      <Node s={{ kind: 'finished' }} label="Terminadas" icon={<CheckCircle2 size={15} color="#1f9d3a" />} />
      <div className="tree-node" style={{ marginTop: 4, color: 'var(--text-muted)' }}>
        <HardDriveDownload size={15} color="#7a7a7a" />
        <span>Colas</span>
      </div>
      {queues.map((q) => (
        <Node
          key={q.id}
          s={{ kind: 'queue', id: q.id }}
          label={q.name + (q.isActive && q.id !== 'main' ? ' ▶' : '')}
          icon={<ListOrdered size={15} color="#7a4fb5" />}
          indent
        />
      ))}
    </div>
  );
};
