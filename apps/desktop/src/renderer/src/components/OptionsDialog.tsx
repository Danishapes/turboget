import React, { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { api } from '../api';
import type { AppSettings, SiteLogin } from '../../../preload/index';
import { AfterDownloadTab } from './options/AfterDownloadTab';
import { CategoriesTab } from './options/CategoriesTab';
import { SiteLoginsTab } from './options/SiteLoginsTab';

type Tab = 'general' | 'save' | 'categories' | 'connection' | 'logins' | 'finish' | 'proxy';

const TABS: Array<[Tab, string]> = [
  ['general', 'General'],
  ['save', 'Guardar en'],
  ['categories', 'Categorías'],
  ['connection', 'Conexión'],
  ['logins', 'Inicios de sesión'],
  ['finish', 'Al terminar'],
  ['proxy', 'Proxy'],
];

export const OptionsDialog: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const [tab, setTab] = useState<Tab>('general');
  const [s, setS] = useState<AppSettings | null>(null);
  const [limitOn, setLimitOn] = useState(false);
  const [limitKb, setLimitKb] = useState(1024);
  // Saved apart from the settings (passwords are encrypted by the main process).
  const [logins, setLogins] = useState<SiteLogin[] | null>(null);

  useEffect(() => {
    api.getSettings().then((cur) => {
      setS(cur);
      setLimitOn(cur.globalSpeedLimitBps > 0);
      if (cur.globalSpeedLimitBps > 0) setLimitKb(Math.round(cur.globalSpeedLimitBps / 1024));
    });
    api.getSiteLogins().then(setLogins);
  }, []);

  if (!s) return null;
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setS({ ...s, [k]: v });

  const save = async () => {
    const { categoryFolders, ...rest } = s;
    void categoryFolders;
    const customCategories = rest.customCategories
      .map((c) => ({ ...c, name: c.name.trim(), folder: c.folder?.trim() ?? '' }))
      .filter((c) => c.name && c.extensions.length);
    await api.saveSettings({ ...rest, customCategories, globalSpeedLimitBps: limitOn ? Math.max(1, limitKb) * 1024 : 0 });
    if (logins) await api.saveSiteLogins(logins.map(({ isNew, ...l }) => (void isNew, l)));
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
      width={620}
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
        {TABS.map(([id, label]) => (
          <button key={id} className={'tab' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>{label}</button>
        ))}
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
            <Check k="preventSleep" label="Impedir que el equipo se suspenda mientras hay descargas en curso" />
            <div className="form-row" style={{ marginTop: 8 }}>
              <label style={{ width: 80 }}>Tema:</label>
              <select className="field" style={{ width: 170 }} value={s.theme} onChange={(e) => set('theme', e.target.value as AppSettings['theme'])}>
                <option value="light">Claro</option>
                <option value="dark">Oscuro</option>
                <option value="system">Según el sistema</option>
              </select>
            </div>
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
            <div className="form-row" style={{ marginTop: 6 }}>
              <label style={{ width: 170 }}>Si el archivo ya existe:</label>
              <select className="field" style={{ width: 260 }} value={s.onDuplicate} onChange={(e) => set('onDuplicate', e.target.value as AppSettings['onDuplicate'])}>
                <option value="rename">Guardar con otro nombre: «archivo (1)»</option>
                <option value="overwrite">Reemplazar el archivo existente</option>
              </select>
            </div>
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
            <div className="form-row">
              <label style={{ width: 220 }}>Conexiones máximas por servidor:</label>
              <select className="field" style={{ width: 80 }} value={s.maxConnectionsPerServer} onChange={(e) => set('maxConnectionsPerServer', Number(e.target.value))}>
                {[4, 8, 12, 16, 24, 32].map((n) => <option key={n} value={n}>{n}</option>)}
                <option value={0}>Sin límite</option>
              </select>
            </div>
            <p className="hint" style={{ marginBottom: 8 }}>
              Suma las conexiones de todas las descargas al mismo servidor. Muchos servidores cortan o bloquean a quien
              abre demasiadas a la vez; con 16 se descarga rápido sin ese riesgo.
            </p>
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
        {tab === 'categories' && <CategoriesTab value={s.customCategories} onChange={(v) => set('customCategories', v)} />}
        {tab === 'logins' && <SiteLoginsTab value={logins} onChange={setLogins} />}
        {tab === 'finish' && <AfterDownloadTab s={s} set={set} />}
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
