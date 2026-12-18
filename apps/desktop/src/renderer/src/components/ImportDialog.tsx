import React, { useMemo, useState } from 'react';
import type { AddDownloadRequest, DownloadQueue } from '@turboget/shared';
import { Dialog } from './Dialog';
import type { ListEntry } from '../../../preload/index';

function nameOf(e: ListEntry): string {
  if (e.filename) return e.filename;
  try {
    const last = new URL(e.url).pathname.split('/').filter(Boolean).pop();
    return last ? decodeURIComponent(last) : new URL(e.url).hostname;
  } catch {
    return e.url;
  }
}

export function toRequest(e: ListEntry, queueId: string, autoStart: boolean): AddDownloadRequest {
  return {
    url: e.url,
    filename: e.filename,
    savePath: e.savePath,
    description: e.description,
    referer: e.referer,
    userAgent: e.userAgent,
    cookies: e.cookies,
    mirrors: e.mirrors,
    hashExpected: e.hashExpected,
    hashAlgorithm: e.hashAlgorithm,
    queueId,
    autoStart,
  };
}

interface Props {
  /** Where the links came from, e.g. "lista.ef2" or "enlaces arrastrados". */
  source: string;
  entries: ListEntry[];
  queues: DownloadQueue[];
  onCancel: () => void;
  onAdd: (requests: AddDownloadRequest[]) => void;
}

/** Choose which links of an imported list (or a drop of several links) to add. */
export const ImportDialog: React.FC<Props> = ({ source, entries, queues, onCancel, onAdd }) => {
  const [checked, setChecked] = useState<Set<number>>(() => new Set(entries.map((_, i) => i)));
  const [queueId, setQueueId] = useState('main');
  const names = useMemo(() => entries.map(nameOf), [entries]);

  const toggle = (i: number) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const add = (autoStart: boolean) =>
    onAdd(entries.filter((_, i) => checked.has(i)).map((e) => toRequest(e, queueId, autoStart)));

  return (
    <Dialog
      title="Añadir enlaces"
      width={600}
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-primary" disabled={!checked.size} onClick={() => add(true)}>Descargar ahora</button>
          <button className="btn" disabled={!checked.size} onClick={() => add(false)}>Descargar más tarde</button>
          <button className="btn" onClick={onCancel}>Cancelar</button>
        </>
      }
    >
      <p style={{ marginBottom: 6 }}>
        {entries.length === 1 ? 'Se encontró 1 enlace' : `Se encontraron ${entries.length} enlaces`} en {source}.
      </p>
      <div style={{ display: 'flex', gap: 10, marginBottom: 6 }}>
        <button className="btn" onClick={() => setChecked(new Set(entries.map((_, i) => i)))}>Marcar todos</button>
        <button className="btn" onClick={() => setChecked(new Set())}>Desmarcar todos</button>
        <span style={{ flex: 1 }} />
        <label style={{ alignSelf: 'center' }}>Cola:</label>
        <select className="field" style={{ width: 160 }} value={queueId} onChange={(e) => setQueueId(e.target.value)}>
          {queues.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
        </select>
      </div>
      <div className="pick-list">
        {entries.map((e, i) => (
          <label key={i} className="pick-row" title={e.url}>
            <input type="checkbox" checked={checked.has(i)} onChange={() => toggle(i)} />
            <span className="pick-name">
              {names[i]}
              <br />
              <span className="pick-url">{e.url}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="hint" style={{ marginTop: 6 }}>
        {checked.size} de {entries.length} marcados. Cada archivo se guarda en la carpeta de su tipo, salvo que la lista indique otra.
      </p>
    </Dialog>
  );
};
