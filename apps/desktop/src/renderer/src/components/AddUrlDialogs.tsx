import React, { useEffect, useRef, useState } from 'react';
import type { AddDownloadRequest, DownloadQueue } from '@turboget/shared';
import { allCategories, categoryOf, OTHER_CATEGORY, sanitizeFilename } from '@turboget/shared';
import { Dialog } from './Dialog';
import { api } from '../api';
import { IntegrityOptions, parseIntegrity, type IntegrityInput } from './add/IntegrityOptions';
import { DuplicateNotice, type DuplicateChoice } from './add/DuplicateNotice';
import {
  formatBytes, hasSingleVideo, isAudioFormat, isMediaPlatform, isPlaylistUrl, looksLikeUrl, MEDIA_FORMATS,
} from '../utils/formatters';

type PlaylistState =
  | { state: 'loading' }
  | { state: 'ok'; title: string; entries: { id: string; url: string; title: string; duration?: number }[] }
  | { state: 'error' };

const fmtDuration = (s?: number) =>
  s === undefined ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Prefill that comes from the clipboard, the browser extension or the Add URL step. */
export interface NewDownloadDraft {
  url: string;
  filename?: string;
  headers?: Record<string, string>;
  auth?: { username: string; password: string; type: 'basic' };
  format?: string;
}

// ---------------------------------------------------------------------------
// Step 1 — "Enter new address to download"
// ---------------------------------------------------------------------------

export const AddUrlDialog: React.FC<{
  initialUrl?: string;
  onCancel: () => void;
  onNext: (draft: NewDownloadDraft) => void;
}> = ({ initialUrl = '', onCancel, onNext }) => {
  const [url, setUrl] = useState(initialUrl);
  const [useAuth, setUseAuth] = useState(false);
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    if (!initialUrl) {
      // Prefill with a URL found in the clipboard
      api.readClipboard().then((text) => {
        const t = text.trim();
        if (looksLikeUrl(t)) {
          setUrl((cur) => cur || t);
          setTimeout(() => inputRef.current?.select(), 0);
        }
      }).catch(() => {});
    }
  }, [initialUrl]);

  const valid = looksLikeUrl(url.trim());
  const submit = () => {
    if (!valid) return;
    onNext({
      url: url.trim(),
      auth: useAuth && user ? { username: user, password: pass, type: 'basic' } : undefined,
    });
  };

  return (
    <Dialog
      title="Introduzca la nueva dirección para descargar"
      width={520}
      onClose={onCancel}
      onEnter={submit}
      footer={
        <>
          <button className="btn btn-primary" disabled={!valid} onClick={submit}>Aceptar</button>
          <button className="btn" onClick={onCancel}>Cancelar</button>
        </>
      }
    >
      <div className="form-row stack">
        <label htmlFor="add-url">Dirección:</label>
        <input
          id="add-url"
          ref={inputRef}
          className="field"
          value={url}
          placeholder="https://ejemplo.com/archivo.zip"
          onChange={(e) => setUrl(e.target.value)}
          spellCheck={false}
        />
        {url.trim() && !valid && <span className="error-text">La dirección debe empezar por http://, https:// o ftp://</span>}
      </div>
      <label className="check">
        <input type="checkbox" checked={useAuth} onChange={(e) => setUseAuth(e.target.checked)} />
        Usar autorización
      </label>
      <div className="form-row">
        <label>Usuario:</label>
        <input className="field" disabled={!useAuth} value={user} onChange={(e) => setUser(e.target.value)} />
      </div>
      <div className="form-row">
        <label>Contraseña:</label>
        <input className="field" type="password" disabled={!useAuth} value={pass} onChange={(e) => setPass(e.target.value)} />
      </div>
    </Dialog>
  );
};

// ---------------------------------------------------------------------------
// Step 2 — "Download File Info"
// ---------------------------------------------------------------------------

type Probe =
  | { state: 'loading' }
  | { state: 'ok'; totalBytes: number; acceptRanges: boolean; mimeType?: string; isHtml: boolean }
  | { state: 'error'; message: string };

export const FileInfoDialog: React.FC<{
  draft: NewDownloadDraft;
  queues: DownloadQueue[];
  onCancel: () => void;
  /** Resolves with the added item so the caller can open the progress dialog. */
  onSubmit: (req: AddDownloadRequest, startNow: boolean) => void;
  /** Several downloads at once (the videos of a playlist). */
  onSubmitMany: (reqs: AddDownloadRequest[], startNow: boolean) => void;
}> = ({ draft, queues, onCancel, onSubmit, onSubmitMany }) => {
  const media = isMediaPlatform(draft.url) || Boolean(draft.format);
  const [probe, setProbe] = useState<Probe>(media ? { state: 'ok', totalBytes: 0, acceptRanges: false, isHtml: false } : { state: 'loading' });
  const [filename, setFilename] = useState(draft.filename ?? '');
  const [folder, setFolder] = useState('');
  const [folderTouched, setFolderTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [queueId, setQueueId] = useState('main');
  const [connections, setConnections] = useState(8);
  const [format, setFormat] = useState(draft.format ?? 'best');
  const [integrity, setIntegrity] = useState<IntegrityInput>({ hash: '', mirrors: '' });
  const checks = parseIntegrity(integrity);
  // Set when a file with this name is already in the folder.
  const [duplicate, setDuplicate] = useState<DuplicateChoice | null>(null);
  const audio = isAudioFormat(format);

  // Playlists: list the videos and let the user pick (like a "download all links" list).
  const playlistLink = media && isPlaylistUrl(draft.url);
  const singleAvailable = !playlistLink || hasSingleVideo(draft.url);
  const [scope, setScope] = useState<'list' | 'single'>(playlistLink ? 'list' : 'single');
  const [playlist, setPlaylist] = useState<PlaylistState>({ state: 'loading' });
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    api.getSettings().then((s) => setConnections(s.defaultConnections));
  }, []);

  useEffect(() => {
    if (!playlistLink) return;
    let alive = true;
    api.getPlaylist(draft.url).then((p) => {
      if (!alive) return;
      if (p && p.entries.length) {
        setPlaylist({ state: 'ok', title: p.title, entries: p.entries });
        setPicked(new Set(p.entries.map((e) => e.id)));
      } else {
        setPlaylist({ state: 'error' });
        if (singleAvailable) setScope('single');
      }
    });
    return () => { alive = false; };
  }, [draft.url, playlistLink, singleAvailable]);

  useEffect(() => {
    if (media) return;
    let alive = true;
    api.probeUrl(draft.url, { headers: draft.headers, auth: draft.auth }).then((r) => {
      if (!alive) return;
      if (r.ok) {
        setProbe({ state: 'ok', totalBytes: r.totalBytes ?? 0, acceptRanges: Boolean(r.acceptRanges), mimeType: r.mimeType, isHtml: Boolean(r.isHtml) });
        setFilename((cur) => cur || r.filename || '');
      } else {
        setProbe({ state: 'error', message: r.error ?? 'No se pudo conectar' });
      }
    });
    return () => { alive = false; };
  }, [draft.url, draft.headers, draft.auth, media]);

  // Destination follows the category of the file name unless the user picked a folder.
  // Videos without a name yet go to Video, audio to Music.
  const categoryProbe = media ? (audio ? 'x.mp3' : 'x.mp4') : filename || 'x.bin';
  useEffect(() => {
    if (folderTouched) return;
    let alive = true;
    api.getCategoryFolder(categoryProbe).then((f) => alive && setFolder(f));
    return () => { alive = false; };
  }, [categoryProbe, folderTouched]);

  const category = media ? categoryOf(categoryProbe) : filename ? categoryOf(filename) : OTHER_CATEGORY;
  const listMode = playlistLink && scope === 'list';
  const canStart = listMode
    ? playlist.state === 'ok' && picked.size > 0
    : singleAvailable && (filename.trim().length > 0 || media) && (media || (!checks.hashError && !checks.mirrorsError));

  const submit = (startNow: boolean) => {
    if (!canStart) return;
    if (listMode && playlist.state === 'ok') {
      const ext = audio ? '.mp3' : '.mp4';
      const dir = folder ? `${folder}${folder.includes('\\') ? '\\' : '/'}${sanitizeFilename(playlist.title, 'Playlist')}` : undefined;
      onSubmitMany(
        playlist.entries
          .filter((e) => picked.has(e.id))
          .map((e) => ({
            url: e.url,
            filename: sanitizeFilename(e.title, 'video') + ext,
            savePath: dir,
            format,
            queueId,
            connectionsLimit: connections,
            autoStart: startNow,
          })),
        startNow
      );
      return;
    }
    onSubmit(
      {
        url: draft.url,
        filename: filename.trim() || undefined,
        savePath: folder || undefined,
        description: description.trim() || undefined,
        headers: draft.headers,
        auth: draft.auth,
        format: media ? format : draft.format,
        queueId,
        connectionsLimit: connections,
        autoStart: startNow,
        ...(duplicate ? { onDuplicate: duplicate } : {}),
        ...(media ? {} : {
          hashExpected: checks.hashExpected,
          hashAlgorithm: checks.hashAlgorithm,
          mirrors: checks.mirrors.length ? checks.mirrors : undefined,
        }),
      },
      startNow
    );
  };

  const browse = async () => {
    const dir = await api.selectDirectory(folder);
    if (dir) {
      setFolder(dir);
      setFolderTouched(true);
    }
  };

  const sizeText =
    probe.state === 'loading' ? 'Obteniendo información...' :
    probe.state === 'error' ? 'Desconocido' :
    probe.totalBytes > 0 ? formatBytes(probe.totalBytes) + ` (${probe.totalBytes.toLocaleString('es-ES')} bytes)` :
    media ? 'Se determinará al descargar' : 'Desconocido';

  return (
    <Dialog
      title="Información de la descarga"
      width={580}
      onClose={onCancel}
      onEnter={() => submit(true)}
      footer={
        <>
          <button className="btn btn-primary" disabled={!canStart} onClick={() => submit(true)}>Iniciar descarga</button>
          <button className="btn" disabled={!canStart} onClick={() => submit(false)}>Descargar más tarde</button>
          <button className="btn" onClick={onCancel}>Cancelar</button>
        </>
      }
    >
      <div className="form-row">
        <label>URL</label>
        <input className="field" readOnly value={draft.url} title={draft.url} />
      </div>
      <div className="form-row">
        <label>Categoría</label>
        <select
          className="field"
          value={category.id}
          onChange={(e) => {
            if (folderTouched) return;
            // Changing category only affects the suggested folder name
            api.getCategoryFolder('x.' + (allCategories().find((c) => c.id === e.target.value)?.extensions[0] ?? 'bin')).then(setFolder);
          }}
          disabled
        >
          {[...allCategories(), OTHER_CATEGORY].map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div className="form-row">
        <label>Guardar como</label>
        <input className="field" value={folder} onChange={(e) => { setFolder(e.target.value); setFolderTouched(true); }} />
        <button className="btn" style={{ minWidth: 34, padding: '3px 8px' }} onClick={browse} title="Examinar">...</button>
      </div>
      {media && (
        <div className="form-row">
          <label>Formato</label>
          <select className="field" value={format} onChange={(e) => setFormat(e.target.value)}>
            {MEDIA_FORMATS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </div>
      )}
      {!listMode && (
        <div className="form-row">
          <label>Nombre de archivo</label>
          <input
            className="field"
            value={filename}
            placeholder={media ? 'Automático (título del vídeo)' : ''}
            onChange={(e) => setFilename(e.target.value)}
          />
        </div>
      )}
      {!listMode && !media && <DuplicateNotice folder={folder} filename={filename} value={duplicate} onChange={setDuplicate} />}
      <div className="form-row">
        <label>Descripción</label>
        <input className="field" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="form-row">
        <label>Añadir a la cola</label>
        <select className="field" value={queueId} onChange={(e) => setQueueId(e.target.value)}>
          {queues.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
        </select>
        <label style={{ width: 'auto' }}>Conexiones</label>
        <select className="field" style={{ width: 70 }} value={connections} onChange={(e) => setConnections(Number(e.target.value))}>
          {[1, 2, 4, 6, 8, 12, 16, 24, 32].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>

      {playlistLink && (
        <div className="group" style={{ marginTop: 12 }}>
          <span className="group-title">Lista de reproducción</span>
          {singleAvailable && (
            <div style={{ display: 'flex', gap: 16, marginBottom: 6 }}>
              <label className="check">
                <input type="radio" name="pl-scope" checked={scope === 'list'} disabled={playlist.state === 'error'} onChange={() => setScope('list')} />
                Toda la lista
              </label>
              <label className="check">
                <input type="radio" name="pl-scope" checked={scope === 'single'} onChange={() => setScope('single')} />
                Solo este vídeo
              </label>
            </div>
          )}
          {playlist.state === 'loading' && <p className="hint">Leyendo la lista de vídeos...</p>}
          {playlist.state === 'error' && (
            <p className="error-text" style={{ marginBottom: 8 }}>
              No se pudo leer la lista{singleAvailable ? '. Puedes descargar solo este vídeo.' : ' (puede ser privada o no existir).'}
            </p>
          )}
          {playlist.state === 'ok' && scope === 'list' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span className="hint">
                  «{playlist.title}» — {picked.size} de {playlist.entries.length} seleccionados. Se guardarán en una carpeta con ese nombre.
                </span>
                <span style={{ display: 'flex', gap: 4 }}>
                  <button className="btn" onClick={() => setPicked(new Set(playlist.entries.map((e) => e.id)))}>Todos</button>
                  <button className="btn" onClick={() => setPicked(new Set())}>Ninguno</button>
                </span>
              </div>
              <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--border-subtle)', background: 'var(--bg-field)', marginBottom: 6 }}>
                {playlist.entries.map((e, i) => (
                  <label key={e.id} className="check" style={{ margin: 0, padding: '2px 6px' }}>
                    <input
                      type="checkbox"
                      checked={picked.has(e.id)}
                      onChange={(ev) => {
                        const next = new Set(picked);
                        if (ev.target.checked) next.add(e.id);
                        else next.delete(e.id);
                        setPicked(next);
                      }}
                    />
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {i + 1}. {e.title}
                    </span>
                    <span className="hint">{fmtDuration(e.duration)}</span>
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {!listMode && (
      <div className="group" style={{ marginTop: 12 }}>
        <span className="group-title">Información del servidor</span>
        <div className="kv" style={{ paddingBottom: 6 }}>
          <span className="k">Tamaño</span><span className="v">{sizeText}</span>
          <span className="k">Reanudable</span>
          <span className="v">
            {probe.state === 'ok' ? (media ? 'Sí' : probe.acceptRanges ? 'Sí (descarga multiconexión)' : 'No (una sola conexión)') : probe.state === 'loading' ? '...' : '—'}
          </span>
          <span className="k">Tipo</span><span className="v">{probe.state === 'ok' ? (probe.mimeType ?? '—') : '—'}</span>
        </div>
        {probe.state === 'error' && (
          <p className="error-text" style={{ marginBottom: 8 }}>
            {probe.message}. Puedes iniciar la descarga igualmente si indicas un nombre de archivo.
          </p>
        )}
        {probe.state === 'ok' && probe.isHtml && (
          <p className="error-text" style={{ marginBottom: 8 }}>
            El servidor devuelve una página web, no un archivo. Puede que el enlace requiera iniciar sesión o haya caducado.
          </p>
        )}
      </div>
      )}

      {!listMode && !media && <IntegrityOptions value={integrity} onChange={setIntegrity} />}
    </Dialog>
  );
};
