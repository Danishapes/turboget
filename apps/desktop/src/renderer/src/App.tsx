import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AddDownloadRequest, DownloadItem, DownloadQueue } from '@turboget/shared';
import { setCustomCategories } from '@turboget/shared';
import { api } from './api';
import { MenuBar, ContextMenu, type MenuDef, type MenuEntry } from './components/Menu';
import { Toolbar } from './components/Toolbar';
import { CategoryTree, matchesSelection, type TreeSelection } from './components/CategoryTree';
import { DownloadGrid } from './components/DownloadGrid';
import { Dialog } from './components/Dialog';
import { AddUrlDialog, FileInfoDialog, type NewDownloadDraft } from './components/AddUrlDialogs';
import { CompleteDialog } from './components/progress/CompleteDialog';
import { OptionsDialog } from './components/OptionsDialog';
import { SchedulerModal } from './components/SchedulerModal';
import { BatchDownloadModal } from './components/BatchDownloadModal';
import { SiteGrabberModal } from './components/SiteGrabberModal';
import { BrowserExtensionModal } from './components/BrowserExtensionModal';
import { formatBytes, formatDate, formatSpeed, isAudioFormat, isMediaPlatform, mediaBaseName } from './utils/formatters';
import { playCompleteSound, playErrorSound } from './utils/sounds';
import { SearchBox, matchesSearch } from './components/SearchBox';
import { ImportDialog } from './components/ImportDialog';
import { useDropLinks, type DroppedLinks } from './hooks/useDropLinks';
import { TutorialDialog } from './components/tutorial/TutorialDialog';
import type { AppSettings } from '../../preload/index';

type ConfirmState = { ids: string[]; hasCompleted: boolean } | null;

export const App: React.FC = () => {
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [queues, setQueues] = useState<DownloadQueue[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selection, setSelection] = useState<TreeSelection>({ kind: 'all' });
  const [ctx, setCtx] = useState<{ x: number; y: number; item: DownloadItem | null } | null>(null);

  // Dialogs
  const [addUrl, setAddUrl] = useState<{ initial: string } | null>(null);
  // Downloads waiting for the "Download info" dialog; captures that arrive together are shown one after another.
  const [drafts, setDrafts] = useState<NewDownloadDraft[]>([]);
  const draft = drafts[0] ?? null;
  const pushDraft = (d: NewDownloadDraft) => setDrafts((q) => (q.some((x) => x.url === d.url) ? q : [...q, d]));
  const closeDraft = () => setDrafts((q) => q.slice(1));
  const [completeItem, setCompleteItem] = useState<DownloadItem | null>(null);
  const [options, setOptions] = useState(false);
  const [scheduler, setScheduler] = useState(false);
  const [batch, setBatch] = useState(false);
  const [grabber, setGrabber] = useState(false);
  const [browserInt, setBrowserInt] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<ConfirmState>(null);
  const [alsoDeleteFiles, setAlsoDeleteFiles] = useState(false);
  const [props, setProps] = useState<DownloadItem | null>(null);
  const [refresh, setRefresh] = useState<{ id: string; url: string } | null>(null);
  const [about, setAbout] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [showCompleteDialog, setShowCompleteDialog] = useState(true);
  const [search, setSearch] = useState('');
  // Beginner's tutorial: opens by itself until it has been seen once.
  const [tutorial, setTutorial] = useState(false);
  // Links from Importar lista or dropped on the window, waiting to be picked.
  const [importing, setImporting] = useState<DroppedLinks | null>(null);
  // Bumped when the custom categories change, so the tree and the icons redraw.
  const [, setCategoriesVersion] = useState(0);

  const anyDialogOpen = useRef(false);
  anyDialogOpen.current = Boolean(addUrl || draft || options || scheduler || batch || grabber || browserInt || confirmDelete || props || refresh || about || importing || notice || completeItem || tutorial);

  const applySettings = useCallback((s: AppSettings) => {
    setShowCompleteDialog(s.showCompleteDialog);
    setCustomCategories(s.customCategories ?? []);
    setCategoriesVersion((v) => v + 1);
  }, []);

  // ---- data sync -------------------------------------------------------

  const pendingUpdates = useRef(new Map<string, DownloadItem>());

  const upsert = useCallback((item: DownloadItem) => {
    setDownloads((prev) => {
      const idx = prev.findIndex((d) => d.id === item.id);
      if (idx < 0) return [...prev, item];
      const next = prev.slice();
      next[idx] = { ...prev[idx], ...item };
      return next;
    });
  }, []);

  const reloadAll = useCallback(async () => {
    const [items, q] = await Promise.all([api.getDownloads(), api.getQueues()]);
    setDownloads(items);
    setQueues(q);
  }, []);

  useEffect(() => {
    void reloadAll();
    api.getSettings().then((s) => {
      applySettings(s);
      if (!s.tutorialSeen) setTutorial(true);
    });
    api.getAppVersion().then(setAppVersion);

    // Progress arrives every 250 ms per task: coalesce into one render per tick.
    const flush = setInterval(() => {
      if (pendingUpdates.current.size === 0) return;
      const batchItems = pendingUpdates.current;
      pendingUpdates.current = new Map();
      setDownloads((prev) => {
        let changed = false;
        const next = prev.map((d) => {
          const u = batchItems.get(d.id);
          if (!u) return d;
          changed = true;
          return { ...d, ...u };
        });
        return changed ? next : prev;
      });
    }, 250);

    const offs = [
      api.onTaskAdded(upsert),
      api.onProgress((item) => pendingUpdates.current.set(item.id, item)),
      api.onStatusChanged(({ item }) => {
        pendingUpdates.current.delete(item.id);
        upsert(item);
      }),
      api.onCompleted(({ item, inWindow }) => {
        pendingUpdates.current.delete(item.id);
        upsert(item);
        // Read the settings now: they may have been changed from a progress window.
        api.getSettings().then((s) => {
          // Only the main window plays it, so a download with its own window does not sound twice.
          if (s.soundOnComplete) playCompleteSound();
          if (inWindow) return; // its own progress window shows the result
          setShowCompleteDialog(s.showCompleteDialog);
          if (s.showCompleteDialog) setCompleteItem(item);
        });
      }),
      api.onTaskRemoved((id) => {
        pendingUpdates.current.delete(id);
        setDownloads((prev) => prev.filter((d) => d.id !== id));
      }),
      // The status event already carries the error item; here only the sound.
      api.onError(() => {
        api.getSettings().then((s) => s.soundOnComplete && playErrorSound());
      }),
      api.onClipboardUrlDetected((url) => {
        if (anyDialogOpen.current) return;
        pushDraft({ url });
      }),
      api.onNewDownloadRequest((req) => {
        setAddUrl(null);
        pushDraft({ url: req.url, filename: req.filename, headers: req.headers, format: req.format });
      }),
      api.onTriggerNewDownload(() => setAddUrl({ initial: '' })),
      api.onSpeedLimitChanged(() => { /* shown in options only */ }),
    ];
    // Listeners are in place: let the main process deliver downloads captured during startup.
    void api.rendererReady();
    return () => {
      clearInterval(flush);
      offs.forEach((off) => off());
    };
  }, [reloadAll, upsert, applySettings]);

  // ---- derived ---------------------------------------------------------

  const visible = useMemo(
    () => downloads.filter((d) => matchesSelection(d, selection) && matchesSearch(d, search)),
    [downloads, selection, search]
  );
  const selectedItems = useMemo(() => downloads.filter((d) => selectedIds.has(d.id)), [downloads, selectedIds]);
  const totalSpeed = downloads.reduce((a, d) => a + (d.status === 'downloading' ? d.speedBps ?? 0 : 0), 0);
  const activeCount = downloads.filter((d) => d.status === 'downloading').length;

  const canResume = selectedItems.some((d) => d.status !== 'downloading' && d.status !== 'completed');
  const canStop = selectedItems.some((d) => d.status === 'downloading' || d.status === 'queued');

  // ---- actions ---------------------------------------------------------

  const handleAdd = async (req: AddDownloadRequest, startNow: boolean) => {
    let item: DownloadItem;
    try {
      item = await api.addDownload(req);
    } catch (e) {
      // Keep the dialog open (another folder can be chosen) and say why instead of losing the download.
      const why = String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      setNotice(`No se pudo añadir la descarga en esa carpeta: ${why}`);
      return;
    }
    closeDraft();
    upsert(item);
    setSelectedIds(new Set([item.id]));
    if (startNow) void api.openProgressWindow(item.id);
  };

  const handleAddMany = async (reqs: AddDownloadRequest[], _startNow: boolean) => {
    closeDraft();
    if (reqs.length === 0) return;
    await api.addBatchDownloads(reqs, reqs[0].queueId);
    setDownloads(await api.getDownloads());
  };

  /** Same video again in another format (e.g. a finished video as MP3), as a new download. */
  const downloadAs = async (items: DownloadItem[], format: string) => {
    const ext = isAudioFormat(format) ? '.mp3' : '.mp4';
    for (const d of items) {
      const base = mediaBaseName(d.filename || '');
      const item = await api.addDownload({
        url: d.url,
        filename: base ? base + ext : undefined,
        format,
        queueId: d.queueId,
        autoStart: true,
      });
      upsert(item);
    }
  };

  const checkAppUpdate = async () => {
    setNotice('Buscando una versión nueva de TurboGet...');
    const res = await api.checkForUpdates();
    if (res.status === 'latest') setNotice(`TurboGet ya está al día (versión ${res.version}).`);
    else if (res.status === 'ready') setNotice(null); // TurboGet asks whether to install it now
    else if (res.status === 'available') {
      setNotice(`Hay una versión nueva (${res.version}). Se abrirá la página de descarga.`);
      void api.openExternal(res.url);
    } else if (res.status === 'busy') setNotice(`Ya se está descargando la actualización${res.version ? ` (versión ${res.version})` : ''}. Te avisará al terminar.`);
    else setNotice(res.error);
  };

  const checkYtDlp = async () => {
    setNotice('Buscando actualizaciones del módulo de vídeo...');
    const res = await api.updateYtDlp();
    setNotice(
      !res ? 'No se pudo comprobar la actualización. Revisa tu conexión a Internet.'
      : res.updated ? `Módulo de vídeo actualizado a la versión ${res.version}.`
      : `El módulo de vídeo ya está al día (versión ${res.version}).`
    );
  };

  const resumeItems = (items: DownloadItem[]) => {
    for (const d of items) {
      if (d.status === 'downloading' || d.status === 'completed') continue;
      void api.resumeDownload(d.id);
    }
  };
  const stopItems = (items: DownloadItem[]) => {
    for (const d of items) if (d.status === 'downloading' || d.status === 'queued') void api.pauseDownload(d.id);
  };

  const askDelete = (items: DownloadItem[]) => {
    if (items.length === 0) return;
    setAlsoDeleteFiles(false);
    setConfirmDelete({ ids: items.map((d) => d.id), hasCompleted: items.some((d) => d.status === 'completed') });
  };

  const doDelete = async () => {
    if (!confirmDelete) return;
    const ids = confirmDelete.ids;
    setConfirmDelete(null);
    // Off the list at once; the engine finishes closing connections in the background.
    setDownloads((prev) => prev.filter((d) => !ids.includes(d.id)));
    setSelectedIds(new Set());
    await Promise.all(ids.map((id) => api.deleteDownload(id, alsoDeleteFiles)));
  };

  const deleteCompleted = () => askDelete(downloads.filter((d) => d.status === 'completed'));

  const stopAll = async () => {
    await api.pauseAll();
  };

  const startQueue = async () => {
    const qid = selection.kind === 'queue' ? selection.id : 'main';
    await api.startQueue(qid);
    setQueues(await api.getQueues());
  };
  const stopQueue = async () => {
    const qid = selection.kind === 'queue' ? selection.id : 'main';
    await api.pauseQueue(qid);
    setQueues(await api.getQueues());
  };

  const openItem = (d: DownloadItem) => {
    if (d.status === 'completed') void api.openFile(d.savePath);
    else void api.openProgressWindow(d.id);
  };

  const redownload = async (items: DownloadItem[]) => {
    for (const d of items) await api.redownload(d.id);
  };

  // ---- lists: import, export, drag & drop -------------------------------

  /** One plain link goes to the usual info dialog; several (or a list with names) to the picker. */
  const takeLinks = (links: DroppedLinks) => {
    const [only] = links.entries;
    if (links.entries.length === 1 && !only.filename && !only.savePath) {
      pushDraft({ url: only.url });
      return;
    }
    setImporting(links);
  };

  const importList = async () => {
    const res = await api.importList();
    if (res.ok) setImporting({ entries: res.entries, source: res.fileName });
    else if (res.error) setNotice(res.error);
  };

  const exportList = async (ids?: string[]) => {
    const res = await api.exportList(ids);
    if (res.ok) setNotice(`Lista guardada (${res.count} ${res.count === 1 ? 'descarga' : 'descargas'}):\n${res.path}`);
    else if (res.error) setNotice(res.error);
  };

  const addImported = async (reqs: AddDownloadRequest[]) => {
    setImporting(null);
    if (!reqs.length) return;
    const added = await api.addBatchDownloads(reqs, reqs[0].queueId);
    setDownloads(await api.getDownloads());
    if (added < reqs.length) setNotice(`Se añadieron ${added} de ${reqs.length} enlaces; el resto no se pudo añadir.`);
  };

  const dragging = useDropLinks(takeLinks, () => anyDialogOpen.current || Boolean(document.querySelector('.modal-backdrop, .modal-overlay')));

  // ---- menus -----------------------------------------------------------

  const one = selectedItems.length === 1 ? selectedItems[0] : null;

  const itemEntries = (item: DownloadItem | null): MenuEntry[] => {
    const items = item ? (selectedIds.has(item.id) ? selectedItems : [item]) : selectedItems;
    const first = items[0];
    const has = items.length > 0;
    return [
      { label: 'Abrir', disabled: !(first && first.status === 'completed'), onClick: () => first && api.openFile(first.savePath) },
      { label: 'Abrir carpeta', disabled: !first, onClick: () => first && api.openFolder(first.savePath) },
      { separator: true },
      { label: 'Reanudar', disabled: !items.some((d) => d.status !== 'downloading' && d.status !== 'completed'), onClick: () => resumeItems(items) },
      { label: 'Detener', disabled: !items.some((d) => d.status === 'downloading' || d.status === 'queued'), onClick: () => stopItems(items) },
      { label: 'Volver a descargar', disabled: !has, onClick: () => void redownload(items) },
      { label: 'Actualizar dirección de descarga...', disabled: items.length !== 1, onClick: () => first && setRefresh({ id: first.id, url: first.url }) },
      ...(has && items.every((d) => isMediaPlatform(d.url))
        ? ([
            { separator: true },
            { label: 'Descargar como audio (MP3)', onClick: () => void downloadAs(items, 'audio') },
            { label: 'Descargar como vídeo (mejor calidad)', onClick: () => void downloadAs(items, 'best') },
          ] as MenuEntry[])
        : []),
      { separator: true },
      ...queues.map<MenuEntry>((q) => ({
        label: 'Mover a: ' + q.name,
        disabled: !has,
        onClick: () => items.forEach((d) => void api.assignTaskToQueue(d.id, q.id).then(() => api.getDownloads().then(setDownloads))),
      })),
      { separator: true },
      { label: 'Copiar dirección', disabled: !first, onClick: () => first && api.copyToClipboard(first.url) },
      { label: 'Eliminar', shortcut: 'Supr', disabled: !has, onClick: () => askDelete(items) },
      { separator: true },
      { label: 'Propiedades', disabled: !first, onClick: () => first && setProps(first) },
    ];
  };

  const menus: MenuDef[] = [
    {
      label: 'Tareas',
      entries: [
        { label: 'Añadir URL...', shortcut: 'Ctrl+N', onClick: () => setAddUrl({ initial: '' }) },
        { label: 'Descarga por lotes...', onClick: () => setBatch(true) },
        { label: 'Site Grabber...', onClick: () => setGrabber(true) },
        { separator: true },
        { label: 'Importar lista...', onClick: () => void importList() },
        { label: 'Exportar lista...', disabled: downloads.length === 0, onClick: () => void exportList() },
        { label: 'Exportar las seleccionadas...', disabled: selectedItems.length === 0, onClick: () => void exportList(selectedItems.map((d) => d.id)) },
        { separator: true },
        { label: 'Salir', onClick: () => void api.quit() },
      ],
    },
    { label: 'Archivo', entries: itemEntries(null).filter((e) => !('label' in e) || !e.label.startsWith('Mover a')) },
    {
      label: 'Descargas',
      entries: [
        { label: 'Reanudar', disabled: !canResume, onClick: () => resumeItems(selectedItems) },
        { label: 'Detener', disabled: !canStop, onClick: () => stopItems(selectedItems) },
        { label: 'Detener todas', onClick: () => void stopAll() },
        { separator: true },
        { label: 'Eliminar', shortcut: 'Supr', disabled: selectedItems.length === 0, onClick: () => askDelete(selectedItems) },
        { label: 'Eliminar completadas', onClick: deleteCompleted },
        { separator: true },
        { label: 'Iniciar cola', onClick: () => void startQueue() },
        { label: 'Detener cola', onClick: () => void stopQueue() },
        { label: 'Programador...', onClick: () => setScheduler(true) },
      ],
    },
    {
      label: 'Ver',
      entries: [
        { label: 'Todas las descargas', onClick: () => setSelection({ kind: 'all' }) },
        { label: 'Sin terminar', onClick: () => setSelection({ kind: 'unfinished' }) },
        { label: 'Terminadas', onClick: () => setSelection({ kind: 'finished' }) },
        { separator: true },
        { label: 'Actualizar lista', onClick: () => void reloadAll() },
      ],
    },
    {
      label: 'Opciones',
      entries: [
        { label: 'Preferencias...', onClick: () => setOptions(true) },
        { label: 'Integración con el navegador...', onClick: () => setBrowserInt(true) },
      ],
    },
    {
      label: 'Ayuda',
      entries: [
        { label: 'Tutorial de introducción', onClick: () => setTutorial(true) },
        { separator: true },
        { label: 'Buscar actualizaciones de TurboGet', onClick: () => void checkAppUpdate() },
        { label: 'Actualizar el módulo de vídeo (yt-dlp)', onClick: () => void checkYtDlp() },
        { separator: true },
        { label: 'Acerca de TurboGet', onClick: () => setAbout(true) },
      ],
    },
  ];

  // Global shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && !anyDialogOpen.current) {
        e.preventDefault();
        setAddUrl({ initial: '' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- render ----------------------------------------------------------

  return (
    <div className="app" onContextMenu={(e) => e.preventDefault()}>
      <MenuBar menus={menus} />
      <Toolbar
        hasSelection={selectedItems.length > 0}
        canResume={canResume}
        canStop={canStop}
        speedText={activeCount > 0 ? formatSpeed(totalSpeed) : ''}
        search={<SearchBox value={search} onChange={(v) => { setSearch(v); setSelectedIds(new Set()); }} />}
        onAdd={() => setAddUrl({ initial: '' })}
        onResume={() => resumeItems(selectedItems)}
        onStop={() => stopItems(selectedItems)}
        onStopAll={() => void stopAll()}
        onDelete={() => askDelete(selectedItems)}
        onDeleteCompleted={deleteCompleted}
        onOptions={() => setOptions(true)}
        onScheduler={() => setScheduler(true)}
        onStartQueue={() => void startQueue()}
        onStopQueue={() => void stopQueue()}
        onGrabber={() => setGrabber(true)}
        onBatch={() => setBatch(true)}
        onBrowser={() => setBrowserInt(true)}
      />

      <div className="workspace">
        <CategoryTree downloads={downloads} queues={queues} selection={selection} onSelect={(s) => { setSelection(s); setSelectedIds(new Set()); }} />
        <DownloadGrid
          downloads={visible}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          onOpen={openItem}
          onDeleteKey={() => askDelete(selectedItems)}
          onContextMenu={(e, item) => {
            if (item && !selectedIds.has(item.id)) setSelectedIds(new Set([item.id]));
            setCtx({ x: e.clientX, y: e.clientY, item });
          }}
        />
      </div>

      <div className="statusbar">
        <span>{search ? `${visible.length} de ${downloads.length} descargas` : `${downloads.length} descargas`}</span>
        <span>{activeCount} activas</span>
        <span className="grow" />
        {one && one.status === 'completed' && <span>{one.savePath}</span>}
        <span>Velocidad total: {formatSpeed(totalSpeed) || '0 B/s'}</span>
      </div>

      {ctx && <ContextMenu x={ctx.x} y={ctx.y} entries={itemEntries(ctx.item)} onClose={() => setCtx(null)} />}

      {addUrl && (
        <AddUrlDialog
          initialUrl={addUrl.initial}
          onCancel={() => setAddUrl(null)}
          onNext={(d) => { setAddUrl(null); pushDraft(d); }}
        />
      )}
      {draft && <FileInfoDialog key={draft.url} draft={draft} queues={queues} onCancel={closeDraft} onSubmit={handleAdd} onSubmitMany={handleAddMany} />}

      {completeItem && (
        <CompleteDialog
          item={completeItem}
          onClose={() => setCompleteItem(null)}
          onNeverShow={() => {
            setShowCompleteDialog(false);
            void api.saveSettings({ showCompleteDialog: false });
          }}
        />
      )}

      {options && (
        <OptionsDialog
          onClose={() => setOptions(false)}
          onSaved={() => api.getSettings().then(applySettings)}
        />
      )}

      {confirmDelete && (
        <Dialog
          title="Confirmar eliminación"
          width={420}
          onClose={() => setConfirmDelete(null)}
          onEnter={doDelete}
          footer={
            <>
              <button className="btn btn-primary" onClick={doDelete}>Sí</button>
              <button className="btn" onClick={() => setConfirmDelete(null)}>No</button>
            </>
          }
        >
          <p style={{ marginBottom: 10 }}>
            ¿Quieres eliminar {confirmDelete.ids.length === 1 ? 'la descarga seleccionada' : confirmDelete.ids.length + ' descargas'} de la lista?
          </p>
          {confirmDelete.hasCompleted && (
            <label className="check">
              <input type="checkbox" checked={alsoDeleteFiles} onChange={(e) => setAlsoDeleteFiles(e.target.checked)} />
              Enviar también los archivos descargados a la papelera
            </label>
          )}
        </Dialog>
      )}

      {props && (
        <Dialog title="Propiedades" width={520} onClose={() => setProps(null)} footer={<button className="btn" onClick={() => setProps(null)}>Cerrar</button>}>
          <div className="kv">
            <span className="k">Nombre</span><span className="v">{props.filename}</span>
            <span className="k">Dirección</span><span className="v" title={props.url}>{props.url}</span>
            <span className="k">Ruta</span><span className="v" title={props.savePath}>{props.savePath}</span>
            <span className="k">Tamaño</span><span className="v">{props.totalBytes > 0 ? formatBytes(props.totalBytes) : 'Desconocido'}</span>
            <span className="k">Tipo</span><span className="v">{props.mimeType ?? '—'}</span>
            <span className="k">Añadida</span><span className="v">{formatDate(props.createdAt)}</span>
            <span className="k">Completada</span><span className="v">{formatDate(props.completedAt)}</span>
            <span className="k">Conexiones</span><span className="v">{props.connectionsLimit}</span>
            {props.errorMessage && (<><span className="k">Error</span><span className="v error-text">{props.errorMessage}</span></>)}
          </div>
        </Dialog>
      )}

      {refresh && (
        <Dialog
          title="Actualizar dirección de descarga"
          width={520}
          onClose={() => setRefresh(null)}
          onEnter={() => { void api.refreshDownloadAddress(refresh.id, refresh.url.trim()); setRefresh(null); }}
          footer={
            <>
              <button className="btn btn-primary" onClick={() => { void api.refreshDownloadAddress(refresh.id, refresh.url.trim()); setRefresh(null); }}>Aceptar</button>
              <button className="btn" onClick={() => setRefresh(null)}>Cancelar</button>
            </>
          }
        >
          <p className="hint" style={{ marginBottom: 6 }}>Pega la nueva dirección del mismo archivo (por ejemplo, si el enlace caducó) y reanuda la descarga.</p>
          <input className="field" autoFocus value={refresh.url} onChange={(e) => setRefresh({ ...refresh, url: e.target.value })} />
        </Dialog>
      )}

      {importing && (
        <ImportDialog source={importing.source} entries={importing.entries} queues={queues} onCancel={() => setImporting(null)} onAdd={(r) => void addImported(r)} />
      )}

      {dragging && (
        <div className="drop-overlay">
          <div className="drop-card">
            <strong>Suelta aquí para descargar</strong>
            <span className="hint">Enlaces, texto con direcciones o listas .txt / .ef2 / .json</span>
          </div>
        </div>
      )}

      {notice && (
        <Dialog title="TurboGet" width={400} onClose={() => setNotice(null)} footer={<button className="btn" onClick={() => setNotice(null)}>Aceptar</button>}>
          <p style={{ whiteSpace: 'pre-line', wordBreak: 'break-word' }}>{notice}</p>
        </Dialog>
      )}

      {tutorial && (
        <TutorialDialog
          onClose={() => {
            setTutorial(false);
            void api.saveSettings({ tutorialSeen: true });
          }}
        />
      )}

      {about && (
        <Dialog title="Acerca de TurboGet" width={380} onClose={() => setAbout(false)} footer={<button className="btn" onClick={() => setAbout(false)}>Cerrar</button>}>
          <p style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>TurboGet {appVersion}</p>
          <p>Gestor de descargas con aceleración multiconexión, reanudación, colas y programador.</p>
        </Dialog>
      )}

      {/* Mounted on open: its form state is read from the queues once, so it must see the loaded ones */}
      {scheduler && (
      <SchedulerModal
        key={queues.map((q) => q.id).join()}
        isOpen={scheduler}
        onClose={() => setScheduler(false)}
        queues={queues}
        onUpdateQueue={async (id, updates) => {
          await api.updateQueue(id, updates);
          setQueues(await api.getQueues());
        }}
        onStartQueue={async (id) => { await api.startQueue(id); setQueues(await api.getQueues()); }}
        onPauseQueue={async (id) => { await api.pauseQueue(id); setQueues(await api.getQueues()); }}
      />
      )}
      <BatchDownloadModal isOpen={batch} onClose={() => setBatch(false)} queues={queues} onBatchAdded={() => void reloadAll()} />
      <SiteGrabberModal isOpen={grabber} onClose={() => setGrabber(false)} queues={queues} onGrabbedItemsAdded={() => void reloadAll()} />
      <BrowserExtensionModal isOpen={browserInt} onClose={() => setBrowserInt(false)} />
    </div>
  );
};
