import React, { useEffect, useRef, useState } from 'react';
import type { DownloadItem } from '@turboget/shared';
import { api } from '../../api';
import { percentOf } from '../../utils/formatters';
import { ProgressPanel, closeWhenDone } from './ProgressPanel';
import { CompleteButtons, CompleteInfo } from './CompleteDialog';

/**
 * The whole page of one download's own window (loaded with "#progress=<id>").
 * Pausing, resuming, deleting or closing it never blocks the main window or other downloads.
 */
export const ProgressWindow: React.FC<{ id: string }> = ({ id }) => {
  const [item, setItem] = useState<DownloadItem | null>(null);
  const [details, setDetails] = useState(true);
  const [askDelete, setAskDelete] = useState(false);
  const [completeView, setCompleteView] = useState(false);
  const [never, setNever] = useState(false);
  const showComplete = useRef(true);
  const rootRef = useRef<HTMLDivElement>(null);

  // ---- data -------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    api.getSettings().then((s) => { showComplete.current = s.showCompleteDialog; });
    api.getDownloads().then((list) => {
      if (!alive) return;
      const found = list.find((d) => d.id === id);
      if (found) setItem(found);
      else window.close(); // deleted in the meantime
    });

    const merge = (u: DownloadItem) => {
      if (u.id === id) setItem((prev) => (prev ? { ...prev, ...u } : u));
    };
    const offs = [
      api.onProgress(merge),
      api.onStatusChanged(({ item: u }) => merge(u)),
      api.onCompleted(({ item: u }) => {
        if (u.id !== id) return;
        merge(u);
        if (showComplete.current) setCompleteView(true);
        else if (closeWhenDone()) window.close();
      }),
    ];
    return () => {
      alive = false;
      offs.forEach((off) => off());
    };
  }, [id]);

  // ---- window title and size -------------------------------------------
  useEffect(() => {
    if (!item) return;
    document.title = completeView
      ? 'Descarga completada'
      : (item.totalBytes > 0 ? percentOf(item).toFixed(0) + '% ' : '') + item.filename;
  }, [item, completeView]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const fit = () => void api.fitProgressWindow(el.offsetHeight);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [item !== null, completeView]);

  if (!item) return <div ref={rootRef} className="progress-window"><div className="dialog-body">Cargando...</div></div>;

  const close = () => window.close();

  if (completeView) {
    const done = () => {
      if (never) void api.saveSettings({ showCompleteDialog: false });
      close();
    };
    return (
      <div ref={rootRef} className="progress-window">
        <div className="dialog-body"><CompleteInfo item={item} never={never} onNeverChange={setNever} /></div>
        <div className="dialog-footer"><CompleteButtons item={item} close={done} /></div>
      </div>
    );
  }

  const running = item.status === 'downloading';
  const remove = () => {
    void api.deleteDownload(item.id, false).finally(close);
  };

  return (
    <div ref={rootRef} className="progress-window">
      <div className="dialog-body">
        <ProgressPanel item={item} details={details} />
      </div>
      <div className="dialog-footer">
        {askDelete ? (
          <>
            <span className="grow">¿Eliminar esta descarga? Se borrará lo descargado hasta ahora.</span>
            <button className="btn btn-primary" onClick={remove}>Eliminar</button>
            <button className="btn" onClick={() => setAskDelete(false)}>No</button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => setDetails(!details)}>{details ? '<< Ocultar detalles' : 'Mostrar detalles >>'}</button>
            <span className="grow" />
            {item.finishing ? (
              <button className="btn" disabled>Guardando...</button>
            ) : running ? (
              <button className="btn" onClick={() => void api.pauseDownload(item.id)}>Pausar</button>
            ) : (
              <button className="btn btn-primary" disabled={item.status === 'completed'} onClick={() => void api.resumeDownload(item.id)}>
                {item.status === 'error' ? 'Reintentar' : 'Reanudar'}
              </button>
            )}
            <button className="btn" disabled={item.status === 'completed' || item.finishing} onClick={() => setAskDelete(true)}>Eliminar</button>
            <button className="btn" title="La descarga sigue en segundo plano" onClick={close}>Ocultar</button>
          </>
        )}
      </div>
    </div>
  );
};
