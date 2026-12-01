import React, { useEffect, useState } from 'react';
import type { DownloadItem } from '@turboget/shared';
import { Dialog } from './Dialog';
import { api } from '../api';
import { formatBytes, formatEta, formatSpeed, percentOf } from '../utils/formatters';

type Tab = 'status' | 'limiter' | 'finish';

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

interface Props {
  item: DownloadItem;
  onHide: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
}

export const ProgressDialog: React.FC<Props> = ({ item, onHide, onPause, onResume, onCancel }) => {
  const [tab, setTab] = useState<Tab>('status');
  const [details, setDetails] = useState(true);
  const [limitOn, setLimitOn] = useState(item.speedLimitBps > 0);
  const [limitKb, setLimitKb] = useState(item.speedLimitBps > 0 ? Math.round(item.speedLimitBps / 1024) : 500);
  const [connections, setConnections] = useState(item.connectionsLimit);
  const [closeWhenDone, setCloseWhenDone] = useState(true);

  useEffect(() => {
    try { setCloseWhenDone(localStorage.getItem('tg-close-when-done') !== '0'); } catch { /* ignore */ }
  }, []);

  const applyLimit = (on: boolean, kb: number) => {
    api.updateDownload(item.id, { speedLimitBps: on && kb > 0 ? Math.round(kb * 1024) : 0 });
  };

  const pct = percentOf(item);
  const running = item.status === 'downloading';
  const statusText =
    item.status === 'downloading' ? (item.downloadedBytes > 0 ? 'Recibiendo datos...' : 'Conectando...') :
    item.status === 'paused' ? 'Detenida' :
    item.status === 'queued' ? 'En cola' :
    item.status === 'error' ? 'Error: ' + (item.errorMessage ?? 'desconocido') :
    item.status === 'completed' ? 'Completada' : 'Cancelada';
  const resumable = item.segments && item.segments.length > 1 ? 'Sí' : item.totalBytes > 0 ? (item.segments?.length ? 'No' : '—') : '—';
  const activeConns = item.segments?.filter((s) => s.status === 'downloading').length ?? 0;

  return (
    <Dialog
      title={(item.totalBytes > 0 ? pct.toFixed(0) + '% ' : '') + item.filename}
      width={560}
      onClose={onHide}
      closeOnEscape
      footer={
        <>
          <button className="btn" onClick={() => setDetails(!details)}>{details ? '<< Ocultar detalles' : 'Mostrar detalles >>'}</button>
          <span style={{ flex: 1 }} />
          {running ? (
            <button className="btn" onClick={() => onPause(item.id)}>Pausar</button>
          ) : (
            <button className="btn btn-primary" disabled={item.status === 'completed'} onClick={() => onResume(item.id)}>
              {item.status === 'error' ? 'Reintentar' : 'Reanudar'}
            </button>
          )}
          <button className="btn" onClick={() => onCancel(item.id)}>Cancelar</button>
        </>
      }
    >
      <div className="tabs" style={{ margin: '-12px -12px 0', padding: '8px 8px 0' }}>
        <button className={'tab' + (tab === 'status' ? ' active' : '')} onClick={() => setTab('status')}>Estado de la descarga</button>
        <button className={'tab' + (tab === 'limiter' ? ' active' : '')} onClick={() => setTab('limiter')}>Limitador de velocidad</button>
        <button className={'tab' + (tab === 'finish' ? ' active' : '')} onClick={() => setTab('finish')}>Al terminar</button>
      </div>

      <div className="tab-panel" style={{ margin: '0 -4px 0', minHeight: 230 }}>
        {tab === 'status' && (
          <>
            <div className="kv" style={{ marginBottom: 10 }}>
              <span className="k">URL</span><span className="v" title={item.url}>{item.url}</span>
              <span className="k">Estado</span><span className="v" style={{ color: item.status === 'error' ? 'var(--status-error)' : undefined }}>{statusText}</span>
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
                checked={closeWhenDone}
                onChange={(e) => {
                  setCloseWhenDone(e.target.checked);
                  try { localStorage.setItem('tg-close-when-done', e.target.checked ? '1' : '0'); } catch { /* ignore */ }
                }}
              />
              Cerrar este diálogo cuando termine la descarga
            </label>
            <p className="hint">Para apagar el equipo al terminar una cola usa el Programador.</p>
          </>
        )}
      </div>

      {details && tab === 'status' && (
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
      )}
      {details && tab === 'status' && activeConns > 0 && (
        <p className="hint" style={{ marginTop: 4 }}>{activeConns} conexiones activas</p>
      )}
    </Dialog>
  );
};

// ---------------------------------------------------------------------------

export const CompleteDialog: React.FC<{
  item: DownloadItem;
  onClose: () => void;
  onNeverShow: () => void;
}> = ({ item, onClose, onNeverShow }) => {
  const [never, setNever] = useState(false);
  const close = () => { if (never) onNeverShow(); onClose(); };
  return (
    <Dialog
      title="Descarga completada"
      width={500}
      onClose={close}
      onEnter={() => { api.openFile(item.savePath); close(); }}
      footer={
        <>
          <button className="btn btn-primary" onClick={() => { api.openFile(item.savePath); close(); }}>Abrir</button>
          <button className="btn" onClick={() => { api.openFolder(item.savePath); close(); }}>Abrir carpeta</button>
          <button className="btn" onClick={close}>Cerrar</button>
        </>
      }
    >
      <p style={{ marginBottom: 10, fontWeight: 600 }}>La descarga se ha completado correctamente.</p>
      <div className="kv" style={{ marginBottom: 10 }}>
        <span className="k">Archivo</span><span className="v" title={item.savePath}>{item.filename}</span>
        <span className="k">Guardado en</span><span className="v" title={item.savePath}>{item.savePath}</span>
        <span className="k">Tamaño</span><span className="v">{formatBytes(item.totalBytes)}</span>
        <span className="k">Dirección</span><span className="v" title={item.url}>{item.url}</span>
      </div>
      <label className="check">
        <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} />
        No mostrar este diálogo al terminar
      </label>
    </Dialog>
  );
};
