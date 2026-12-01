import React, { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { api } from '../api';
import type { AppSettings } from '../../../preload/index';

type Tab = 'general' | 'save' | 'connection' | 'proxy';

export const OptionsDialog: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const [tab, setTab] = useState<Tab>('general');
  const [s, setS] = useState<AppSettings | null>(null);
  const [limitOn, setLimitOn] = useState(false);
  const [limitKb, setLimitKb] = useState(1024);

  useEffect(() => {
    api.getSettings().then((cur) => {
      setS(cur);
      setLimitOn(cur.globalSpeedLimitBps > 0);
      if (cur.globalSpeedLimitBps > 0) setLimitKb(Math.round(cur.globalSpeedLimitBps / 1024));
    });
  }, []);

  if (!s) return null;
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setS({ ...s, [k]: v });

  const save = async () => {
    const { categoryFolders, ...rest } = s;
    void categoryFolders;
    await api.saveSettings({ ...rest, globalSpeedLimitBps: limitOn ? Math.max(1, limitKb) * 1024 : 0 });
    onSaved();
    onClose();
  };

  const browse = async () => {
    const dir = await api.selectDirectory(s.saveDirectory);
    if (dir) set('saveDirectory', dir);
  };

  const Check: React.FC<{ k: keyof AppSettings; label: string }> = ({ k, label }) => (
    <label className="check">
      <input type="checkbox" checked={Boolean(s[k])} onChange={(e) => set(k, e.target.checked as never)} />
      {label}
    </label>
  );

  return (
    <Dialog
      title="Opciones"
      width={540}
      onClose={onClose}
      onEnter={save}
      footer={
        <>
          <button className="btn btn-primary" onClick={save}>Aceptar</button>
          <button className="btn" onClick={onClose}>Cancelar</button>
        </>
      }
    >
      <div className="tabs" style={{ margin: '-12px -12px 0', padding: '8px 8px 0' }}>
        <button className={'tab' + (tab === 'general' ? ' active' : '')} onClick={() => setTab('general')}>General</button>
        <button className={'tab' + (tab === 'save' ? ' active' : '')} onClick={() => setTab('save')}>Guardar en</button>
        <button className={'tab' + (tab === 'connection' ? ' active' : '')} onClick={() => setTab('connection')}>Conexión</button>
        <button className={'tab' + (tab === 'proxy' ? ' active' : '')} onClick={() => setTab('proxy')}>Proxy</button>
      </div>
      <div className="tab-panel" style={{ margin: '0 -4px', minHeight: 250 }}>
        {tab === 'general' && (
          <>
            <Check k="monitorClipboard" label="Detectar enlaces de descarga copiados al portapapeles" />
            <Check k="confirmExternal" label="Mostrar el diálogo de información al capturar una descarga desde el navegador" />
            <Check k="showCompleteDialog" label="Mostrar el diálogo de descarga completada" />
            <Check k="closeToTray" label="Al cerrar la ventana, seguir ejecutándose en la bandeja del sistema" />
            <Check
              k="startWithWindows"
              label={api.platform === 'win32' ? 'Iniciar TurboGet al arrancar Windows' : 'Iniciar TurboGet al iniciar sesión'}
            />
          </>
        )}
        {tab === 'save' && (
          <>
            <div className="form-row stack">
              <label>Carpeta de descargas principal:</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="field" value={s.saveDirectory} onChange={(e) => set('saveDirectory', e.target.value)} />
                <button className="btn" style={{ minWidth: 34, padding: '3px 8px' }} onClick={browse}>...</button>
              </div>
            </div>
            <Check k="useCategoryFolders" label="Guardar cada tipo de archivo en su subcarpeta (Compressed, Documents, Music, Programs, Video)" />
            <p className="hint">Los archivos incompletos se guardan en una carpeta temporal y se mueven a su destino al terminar.</p>
          </>
        )}
        {tab === 'connection' && (
          <>
            <div className="form-row">
              <label style={{ width: 220 }}>Conexiones por descarga:</label>
              <select className="field" style={{ width: 80 }} value={s.defaultConnections} onChange={(e) => set('defaultConnections', Number(e.target.value))}>
                {[1, 2, 4, 6, 8, 12, 16, 24, 32].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div className="form-row">
              <label style={{ width: 220 }}>Descargas simultáneas máximas:</label>
              <select className="field" style={{ width: 80 }} value={s.maxConcurrent} onChange={(e) => set('maxConcurrent', Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6, 8, 10, 16].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <label className="check">
              <input type="checkbox" checked={limitOn} onChange={(e) => setLimitOn(e.target.checked)} />
              Limitar la velocidad total de descarga
            </label>
            <div className="form-row">
              <label style={{ width: 220 }}>Velocidad máxima total:</label>
              <input className="field" style={{ width: 90 }} type="number" min={1} disabled={!limitOn} value={limitKb} onChange={(e) => setLimitKb(Number(e.target.value) || 1)} />
              <span>KB/s</span>
            </div>
          </>
        )}
        {tab === 'proxy' && (
          <>
            {([['none', 'Conexión directa (sin proxy)'], ['system', api.platform === 'win32' ? 'Usar el proxy de Windows / del sistema' : 'Usar el proxy del sistema (variables http_proxy / https_proxy)'], ['manual', 'Configuración manual']] as const).map(([mode, label]) => (
              <label key={mode} className='check'>
                <input type='radio' name='proxy-mode' checked={s.proxyMode === mode} onChange={() => set('proxyMode', mode)} />
                {label}
              </label>
            ))}
            <div className='form-row stack'>
              <label>Dirección del proxy (host:puerto, o http://usuario:clave@host:puerto):</label>
              <input className='field' disabled={s.proxyMode !== 'manual'} value={s.proxyUrl} placeholder='192.168.1.1:8080' onChange={(e) => set('proxyUrl', e.target.value)} />
            </div>
            <p className='hint'>Soporta proxies HTTP/HTTPS (con o sin usuario). Los proxies SOCKS no están soportados.</p>
          </>
        )}
      </div>
    </Dialog>
  );
};
