import React, { useState } from 'react';
import type { DownloadItem } from '@turboget/shared';
import { Dialog } from '../Dialog';
import { api } from '../../api';
import { formatBytes } from '../../utils/formatters';

const HASH_LABELS: Record<string, string> = { md5: 'MD5', sha1: 'SHA-1', sha256: 'SHA-256' };

/** File details and the "never show again" box; used in the main window and in progress windows. */
export const CompleteInfo: React.FC<{ item: DownloadItem; never: boolean; onNeverChange: (v: boolean) => void }> = ({
  item, never, onNeverChange,
}) => (
  <>
    <p style={{ marginBottom: 10, fontWeight: 600 }}>La descarga se ha completado correctamente.</p>
    <div className="kv" style={{ marginBottom: 10 }}>
      <span className="k">Archivo</span><span className="v" title={item.savePath}>{item.filename}</span>
      <span className="k">Guardado en</span><span className="v" title={item.savePath}>{item.savePath}</span>
      <span className="k">Tamaño</span><span className="v">{formatBytes(item.totalBytes)}</span>
      <span className="k">Dirección</span><span className="v" title={item.url}>{item.url}</span>
      {item.hashVerified && item.hashAlgorithm && (
        <>
          <span className="k">Verificación</span>
          <span className="v" style={{ color: 'var(--status-downloading)' }}>
            ✓ {HASH_LABELS[item.hashAlgorithm]} correcto: el archivo es idéntico al original
          </span>
        </>
      )}
    </div>
    <label className="check">
      <input type="checkbox" checked={never} onChange={(e) => onNeverChange(e.target.checked)} />
      No mostrar este aviso al terminar
    </label>
  </>
);

export const CompleteButtons: React.FC<{ item: DownloadItem; close: () => void }> = ({ item, close }) => (
  <>
    <button className="btn btn-primary" onClick={() => { api.openFile(item.savePath); close(); }}>Abrir</button>
    <button className="btn" onClick={() => { api.openFolder(item.savePath); close(); }}>Abrir carpeta</button>
    <button className="btn" onClick={close}>Cerrar</button>
  </>
);

/** In the main window, for downloads that finished without their own progress window. */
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
      footer={<CompleteButtons item={item} close={close} />}
    >
      <CompleteInfo item={item} never={never} onNeverChange={setNever} />
    </Dialog>
  );
};
