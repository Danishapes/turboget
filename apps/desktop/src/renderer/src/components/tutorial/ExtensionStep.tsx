import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, FolderOpen, Copy } from 'lucide-react';
import { api } from '../../api';

type BrowserId = 'chrome' | 'edge' | 'brave' | 'opera';

/** The names each browser gives to the switches, in its Spanish interface (English in brackets). */
const BROWSERS: Record<BrowserId, { name: string; page: string; devMode: string; load: string }> = {
  chrome: {
    name: 'Chrome',
    page: 'chrome://extensions',
    devMode: 'Activa «Modo de desarrollador» con el interruptor de arriba a la derecha.',
    load: 'Pulsa el botón «Cargar descomprimida» («Load unpacked») que aparece arriba a la izquierda.',
  },
  edge: {
    name: 'Edge',
    page: 'edge://extensions',
    devMode: 'Activa «Modo de desarrollador» con el interruptor del panel de la izquierda (abajo).',
    load: 'Pulsa «Cargar desempaquetada» («Load unpacked»), arriba en la página.',
  },
  brave: {
    name: 'Brave',
    page: 'brave://extensions',
    devMode: 'Activa «Modo de desarrollador» con el interruptor de arriba a la derecha.',
    load: 'Pulsa «Cargar descomprimida» («Load unpacked»), arriba a la izquierda.',
  },
  opera: {
    name: 'Opera',
    page: 'opera://extensions',
    devMode: 'Activa «Modo de desarrollador» con el botón de arriba a la derecha.',
    load: 'Pulsa «Cargar extensión desempaquetada» («Load unpacked»).',
  },
};

/** The extension pings TurboGet every 30 s; a contact in the last 2 minutes means it is installed. */
const CONNECTED_WITHIN_MS = 2 * 60 * 1000;

export const ExtensionStep: React.FC = () => {
  const [browser, setBrowser] = useState<BrowserId>('chrome');
  const [folder, setFolder] = useState('');
  const [connected, setConnected] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const b = BROWSERS[browser];

  useEffect(() => {
    api.getExtensionInfo().then((i) => setFolder(i.extensionPath)).catch(() => {});
    let alive = true;
    const check = () =>
      api.getExtensionStatus().then((s) => {
        if (alive) setConnected(s.lastContact > 0 && s.now - s.lastContact < CONNECTED_WITHIN_MS);
      });
    void check();
    const t = setInterval(check, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const copy = (text: string, what: string) => {
    void api.copyToClipboard(text);
    setCopied(what);
    setTimeout(() => setCopied((c) => (c === what ? null : c)), 2000);
  };

  return (
    <>
      <p style={{ marginBottom: 8 }}>
        La extensión hace que, al descargar algo en el navegador, lo descargue TurboGet (más rápido y con pausa).
        Solo hay que hacerlo una vez. ¿Qué navegador usas?
      </p>
      <div className="tut-browsers">
        {(Object.keys(BROWSERS) as BrowserId[]).map((id) => (
          <button key={id} className={'btn' + (browser === id ? ' btn-primary' : '')} onClick={() => setBrowser(id)}>
            {BROWSERS[id].name}
          </button>
        ))}
      </div>

      <ol className="tut-steps">
        <li>
          Abre {b.name}, escribe <code>{b.page}</code> en la barra de direcciones (donde van las páginas web) y pulsa Enter.
          <button className="btn tut-inline" onClick={() => copy(b.page, 'page')}>
            <Copy size={12} /> {copied === 'page' ? 'Copiado' : 'Copiar'}
          </button>
        </li>
        <li>{b.devMode}</li>
        <li>{b.load}</li>
        <li>
          Se abre una ventana para elegir una carpeta. Elige la carpeta de la extensión de TurboGet:
          <div className="tut-path">
            <code title={folder}>{folder || 'Buscando...'}</code>
            <button className="btn tut-inline" onClick={() => copy(folder, 'folder')} disabled={!folder}>
              <Copy size={12} /> {copied === 'folder' ? 'Copiada' : 'Copiar ruta'}
            </button>
            <button className="btn tut-inline" onClick={() => void api.openExtensionFolder()}>
              <FolderOpen size={12} /> Abrir carpeta
            </button>
          </div>
          <span className="hint">
            Truco: copia la ruta, pégala arriba en la ventana {api.platform === 'linux' ? '(pulsa Ctrl+L para escribirla)' : '(en la barra de la dirección de la carpeta)'} y
            pulsa «Seleccionar carpeta».
          </span>
        </li>
        <li>
          Para tenerla a mano, pulsa el icono de la pieza de puzle (🧩) junto a la barra de direcciones y la chincheta al lado de TurboGet.
        </li>
      </ol>

      <div className={'tut-status' + (connected ? ' ok' : '')}>
        {connected ? (
          <>
            <CheckCircle2 size={16} /> ¡Listo! La extensión ya está conectada con TurboGet.
          </>
        ) : (
          <>
            <Loader2 size={16} className="tut-spin" /> Esperando a la extensión... al instalarla aparece aquí en unos segundos (como mucho 30).
          </>
        )}
      </div>
      <p className="hint" style={{ marginTop: 6 }}>
        Si el navegador avisa de que hay extensiones en «modo de desarrollador», es normal: TurboGet se instala así porque
        no está en la tienda de extensiones. Puedes repetir estos pasos en cada navegador que uses.
      </p>
    </>
  );
};
