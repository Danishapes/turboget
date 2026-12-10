import React, { useEffect, useState } from 'react';
import type { DownloadItem } from '@turboget/shared';
import { api } from '../../api';
import { formatBytes, formatEta, formatSpeed, percentOf } from '../../utils/formatters';

type Tab = 'status' | 'limiter' | 'finish';

const CLOSE_WHEN_DONE_KEY = 'tg-close-when-done';

/** "Close this window when the download finishes" (shared by every progress window). */
export function closeWhenDone(): boolean {
  try {
    return localStorage.getItem(CLOSE_WHEN_DONE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function statusTextOf(item: DownloadItem): string {
  if (item.finishing) return 'Guardando el archivo...';
  switch (item.status) {
    case 'downloading': return item.downloadedBytes > 0 ? 'Recibiendo datos...' : 'Conectando...';
    case 'paused': return 'Detenida';
    case 'queued': return 'En cola';
    case 'error': return 'Error: ' + (item.errorMessage ?? 'desconocido');
    case 'completed': return 'Completada';
    default: return 'Cancelada';
  }
}

const SegmentBar: React.FC<{ item: DownloadItem }> = ({ item }) => {
  const total = item.totalBytes;
  if (!total || !item.segments?.length) {
    return (
      <div className="big-progress">
        <div className="fill" style={{ width: percentOf(item) + '%' }} />
      </div>
    );
  }
  return (
    <div className="seg-bar" aria-label="Progreso por conexiones">
      {item.segments.map((s) => {
        const doneEnd = Math.min(s.currentByte, s.endByte + 1);
        const left = (s.startByte / total) * 100;
        const width = (Math.max(0, doneEnd - s.startByte) / total) * 100;
        return width > 0 ? (
          <div
            key={s.id}
            className={'seg' + (s.status === 'downloading' ? ' active' : '')}
            style={{ left: left + '%', width: width + '%' }}
          />
        ) : null;
      })}
    </div>
  );
};

const ConnectionsTable: React.FC<{ item: DownloadItem }> = ({ item }) => {
  const activeConns = item.segments?.filter((s) => s.status === 'downloading').length ?? 0;
  return (
    <>
      <table className="conn-table" style={{ marginTop: 10 }}>
        <thead>
          <tr><th style={{ width: 40 }}>N.º</th><th>Descargado</th><th>Información</th></tr>
        </thead>
        <tbody>
          {(item.segments ?? []).slice(0, 32).map((s) => (
            <tr key={s.id}>
              <td>{s.segmentIndex + 1}</td>
              <td>{formatBytes(Math.max(0, Math.min(s.currentByte, s.endByte + 1) - s.startByte))}</td>
              <td>
                {s.status === 'downloading' ? 'Recibiendo datos... ' + formatSpeed(s.speedBps ?? 0)
                  : s.status === 'completed' ? 'Completo'
                  : s.status === 'error' ? 'Error' : 'Esperando'}
              </td>
            </tr>
          ))}
          {!item.segments?.length && (
            <tr><td colSpan={3} className="hint">Sin conexiones activas</td></tr>
          )}
        </tbody>
      </table>
      {activeConns > 0 && <p className="hint" style={{ marginTop: 4 }}>{activeConns} conexiones activas</p>}
    </>
  );
};

/** Tabs of a download's progress window: status, speed limiter and "when finished". */
export const ProgressPanel: React.FC<{ item: DownloadItem; details: boolean }> = ({ item, details }) => {
  const [tab, setTab] = useState<Tab>('status');
  const [limitOn, setLimitOn] = useState(item.speedLimitBps > 0);
  const [limitKb, setLimitKb] = useState(item.speedLimitBps > 0 ? Math.round(item.speedLimitBps / 1024) : 500);
  const [connections, setConnections] = useState(item.connectionsLimit);
  const [closeDone, setCloseDone] = useState(true);

  useEffect(() => setCloseDone(closeWhenDone()), []);

  const applyLimit = (on: boolean, kb: number) => {
    api.updateDownload(item.id, { speedLimitBps: on && kb > 0 ? Math.round(kb * 1024) : 0 });
  };

  const pct = percentOf(item);
  const running = item.status === 'downloading' && !item.finishing;
  const resumable = item.segments && item.segments.length > 1 ? 'Sí' : item.totalBytes > 0 ? (item.segments?.length ? 'No' : '—') : '—';

  return (
    <>
      <div className="tabs" style={{ margin: '-12px -12px 0', padding: '8px 8px 0' }}>
        <button className={'tab' + (tab === 'status' ? ' active' : '')} onClick={() => setTab('status')}>Estado de la descarga</button>
        <button className={'tab' + (tab === 'limiter' ? ' active' : '')} onClick={() => setTab('limiter')}>Limitador de velocidad</button>
        <button className={'tab' + (tab === 'finish' ? ' active' : '')} onClick={() => setTab('finish')}>Al terminar</button>
      </div>

      <div className="tab-panel" style={{ margin: '0 -4px 0', minHeight: 210 }}>
        {tab === 'status' && (
          <>
            <div className="kv" style={{ marginBottom: 10 }}>
              <span className="k">URL</span><span className="v" title={item.url}>{item.url}</span>
              <span className="k">Estado</span><span className="v" style={{ color: item.status === 'error' ? 'var(--status-error)' : undefined }}>{statusTextOf(item)}</span>
              <span className="k">Tamaño</span><span className="v">{item.totalBytes > 0 ? formatBytes(item.totalBytes) : 'Desconocido'}</span>
              <span className="k">Descargado</span>
              <span className="v">{formatBytes(item.downloadedBytes)}{item.totalBytes > 0 ? ` (${pct.toFixed(2)}%)` : ''}</span>
              <span className="k">Velocidad</span><span className="v">{running ? formatSpeed(item.speedBps ?? 0) : ''}</span>
              <span className="k">Tiempo restante</span><span className="v">{running ? formatEta(item.etaSeconds ?? 0) : ''}</span>
              <span className="k">Reanudable</span><span className="v">{resumable}</span>
            </div>
            <SegmentBar item={item} />
            {item.retryCount > 0 && running && <p className="hint" style={{ marginTop: 4 }}>Reintentando... (intento {item.retryCount})</p>}
          </>
        )}

        {tab === 'limiter' && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={limitOn}
                onChange={(e) => { setLimitOn(e.target.checked); applyLimit(e.target.checked, limitKb); }}
              />
              Limitar la velocidad de esta descarga
            </label>
            <div className="form-row">
              <label style={{ width: 'auto' }}>Velocidad máxima:</label>
              <input
                className="field"
                style={{ width: 90 }}
                type="number"
                min={1}
                disabled={!limitOn}
                value={limitKb}
                onChange={(e) => { const v = Math.max(1, Number(e.target.value) || 1); setLimitKb(v); applyLimit(limitOn, v); }}
              />
              <span>KB/s</span>
            </div>
            <div className="form-row">
              <label style={{ width: 'auto' }}>Conexiones:</label>
              <select
                className="field"
                style={{ width: 70 }}
                value={connections}
                disabled={running}
                onChange={(e) => { const n = Number(e.target.value); setConnections(n); api.updateDownload(item.id, { connectionsLimit: n }); }}
              >
                {[1, 2, 4, 6, 8, 12, 16, 24, 32].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              {running && <span className="hint">Se aplica al reanudar</span>}
            </div>
          </>
        )}

        {tab === 'finish' && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={closeDone}
                onChange={(e) => {
                  setCloseDone(e.target.checked);
                  try { localStorage.setItem(CLOSE_WHEN_DONE_KEY, e.target.checked ? '1' : '0'); } catch { /* ignore */ }
                }}
              />
              Cerrar esta ventana cuando termine la descarga
            </label>
            <p className="hint">Para apagar el equipo al terminar una cola usa el Programador.</p>
          </>
        )}
      </div>

      {details && tab === 'status' && <ConnectionsTable item={item} />}
    </>
  );
};
