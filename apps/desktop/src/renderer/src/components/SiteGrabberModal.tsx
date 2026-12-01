import React, { useState } from 'react';
import { Globe, Compass, Download, X, Check, FolderOpen, Loader2, Filter } from 'lucide-react';
import type { DownloadQueue } from '@turboget/shared';

interface DiscoveredResource {
  url: string;
  foundOnUrl: string;
  depth: number;
}

interface SiteGrabberModalProps {
  isOpen: boolean;
  onClose: () => void;
  queues: DownloadQueue[];
  onGrabbedItemsAdded: () => void;
}

const CATEGORY_EXTENSIONS: Record<string, string[]> = {
  Documentos: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt'],
  Imágenes: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'],
  Multimedia: ['.mp4', '.mkv', '.avi', '.mp3', '.wav', '.flac', '.m4a'],
  Comprimidos: ['.zip', '.rar', '.7z', '.tar', '.gz'],
  Programas: ['.exe', '.msi', '.iso', '.dmg'],
};

export const SiteGrabberModal: React.FC<SiteGrabberModalProps> = ({
  isOpen,
  onClose,
  queues,
  onGrabbedItemsAdded,
}) => {
  const [startUrl, setStartUrl] = useState('https://');
  const [maxDepth, setMaxDepth] = useState(2);
  const [sameDomainOnly, setSameDomainOnly] = useState(true);
  const [selectedCategories, setSelectedCategories] = useState<string[]>(['Documentos', 'Comprimidos']);
  const [customExtensions, setCustomExtensions] = useState('');
  const [selectedQueueId, setSelectedQueueId] = useState(queues[0]?.id || 'default');
  const [saveDir, setSaveDir] = useState('');

  const [isCrawling, setIsCrawling] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [results, setResults] = useState<DiscoveredResource[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const toggleCategory = (cat: string) => {
    if (selectedCategories.includes(cat)) {
      setSelectedCategories(selectedCategories.filter((c) => c !== cat));
    } else {
      setSelectedCategories([...selectedCategories, cat]);
    }
  };

  const getActiveExtensions = (): string[] => {
    const list: string[] = [];
    selectedCategories.forEach((cat) => {
      const exts = CATEGORY_EXTENSIONS[cat];
      if (exts) list.push(...exts);
    });
    if (customExtensions.trim()) {
      const customs = customExtensions
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .map((s) => (s.startsWith('.') ? s : `.${s}`))
        .filter(Boolean);
      list.push(...customs);
    }
    return Array.from(new Set(list));
  };

  const handleStartCrawl = async () => {
    if (!startUrl.trim() || startUrl === 'https://') return;
    setError(null);
    setIsCrawling(true);
    setResults([]);
    setSelectedIndices(new Set());

    try {
      const extensions = getActiveExtensions();
      const discovered = await (window as any).turboGetAPI.runSiteGrabber({
        startUrl: startUrl.trim(),
        maxDepth,
        allowedExtensions: extensions,
        sameDomainOnly,
      });

      setResults(discovered);
      setSelectedIndices(new Set(discovered.map((_: any, idx: number) => idx)));
    } catch (err: any) {
      setError(err?.message || 'Error durante la exploración del sitio');
    } finally {
      setIsCrawling(false);
    }
  };

  const handleBrowseDir = async () => {
    try {
      const selected = await (window as any).turboGetAPI.selectDirectory();
      if (selected) setSaveDir(selected);
    } catch {}
  };

  const toggleSelectAll = () => {
    if (selectedIndices.size === results.length) {
      setSelectedIndices(new Set());
    } else {
      setSelectedIndices(new Set(results.map((_, i) => i)));
    }
  };

  const toggleItem = (idx: number) => {
    const next = new Set(selectedIndices);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    setSelectedIndices(next);
  };

  const handleAddDownloads = async () => {
    if (selectedIndices.size === 0) return;
    setIsAdding(true);
    try {
      const selectedItems = results.filter((_, idx) => selectedIndices.has(idx));
      const requests = selectedItems.map((item) => ({
        url: item.url,
        saveDirectory: saveDir || undefined,
        connections: 8,
        queueId: selectedQueueId,
        autoStart: false,
      }));

      await (window as any).turboGetAPI.addBatchDownloads(requests, selectedQueueId);
      onGrabbedItemsAdded();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Error al agregar archivos explorados');
    } finally {
      setIsAdding(false);
    }
  };

  const getFileName = (url: string) => {
    try {
      const pathPart = new URL(url).pathname;
      return pathPart.substring(pathPart.lastIndexOf('/') + 1) || 'archivo';
    } catch {
      return url;
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '780px' }}>
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Compass size={22} color="var(--accent-color)" />
            <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Site Grabber (Explorador y Capturador de Sitios Web)
            </h2>
          </div>
          <button className="btn-icon" onClick={onClose} title="Cerrar">
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* URL & Crawl Button */}
          <div>
            <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '6px' }}>
              URL Inicial del Sitio Web:
            </label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                className="input-field"
                style={{ flex: 1 }}
                value={startUrl}
                onChange={(e) => setStartUrl(e.target.value)}
                placeholder="https://ejemplo.com/recursos"
              />
              <button
                className="btn-primary"
                onClick={handleStartCrawl}
                disabled={isCrawling}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}
              >
                {isCrawling ? <Loader2 size={16} className="spin" /> : <Globe size={16} />}
                {isCrawling ? 'Explorando...' : 'Explorar Sitio'}
              </button>
            </div>
          </div>

          {error && (
            <div style={{ padding: '8px 12px', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', borderRadius: '6px', fontSize: '12px' }}>
              {error}
            </div>
          )}

          {/* Spider Configuration */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', background: 'rgba(255, 255, 255, 0.02)', padding: '12px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                Profundidad Máxima de Enlaces: {maxDepth} {maxDepth === 1 ? 'nivel' : 'niveles'}
              </label>
              <input
                type="range"
                min="1"
                max="4"
                value={maxDepth}
                onChange={(e) => setMaxDepth(parseInt(e.target.value, 10))}
                style={{ width: '100%', cursor: 'pointer' }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '14px' }}>
              <input
                type="checkbox"
                id="sameDomain"
                checked={sameDomainOnly}
                onChange={(e) => setSameDomainOnly(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <label htmlFor="sameDomain" style={{ fontSize: '13px', color: 'var(--text-primary)', cursor: 'pointer' }}>
                Solo enlaces del mismo dominio
              </label>
            </div>
          </div>

          {/* Filter Categories */}
          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '8px' }}>
              <Filter size={14} /> Filtro de Tipos de Archivos a Descargar:
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {Object.keys(CATEGORY_EXTENSIONS).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategory(cat)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    background: selectedCategories.includes(cat) ? 'var(--accent-color)' : 'var(--bg-secondary)',
                    color: selectedCategories.includes(cat) ? '#fff' : 'var(--text-muted)',
                    fontSize: '12px',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Custom extensions */}
          <div>
            <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
              Extensiones adicionales separadas por coma (ej. .epub, .apk, .csv):
            </label>
            <input
              type="text"
              className="input-field"
              placeholder=".epub, .apk, .csv"
              value={customExtensions}
              onChange={(e) => setCustomExtensions(e.target.value)}
            />
          </div>

          {/* Results grid */}
          {results.length > 0 && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>
                  Archivos Encontrados ({selectedIndices.size} / {results.length} seleccionados)
                </span>
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  style={{ background: 'none', border: 'none', color: 'var(--accent-color)', fontSize: '12px', cursor: 'pointer' }}
                >
                  {selectedIndices.size === results.length ? 'Deseleccionar todos' : 'Seleccionar todos'}
                </button>
              </div>

              <div
                style={{
                  maxHeight: '220px',
                  overflowY: 'auto',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  background: 'var(--bg-secondary)',
                  padding: '6px',
                }}
              >
                {results.map((item, idx) => (
                  <div
                    key={idx}
                    onClick={() => toggleItem(idx)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '8px 10px',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      background: selectedIndices.has(idx) ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                      fontSize: '12px',
                      borderBottom: '1px solid rgba(255, 255, 255, 0.03)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIndices.has(idx)}
                      onChange={() => toggleItem(idx)}
                      style={{ cursor: 'pointer' }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {getFileName(item.url)}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.url}
                      </div>
                    </div>
                    <span style={{ fontSize: '10px', padding: '2px 6px', borderRadius: '4px', background: 'rgba(255,255,255,0.06)', color: 'var(--text-muted)' }}>
                      Nivel {item.depth}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Queue & Target Directory for import */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                Asignar a Cola:
              </label>
              <select
                className="input-field"
                style={{ width: '100%', height: '36px' }}
                value={selectedQueueId}
                onChange={(e) => setSelectedQueueId(e.target.value)}
              >
                {queues.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                Carpeta de Descarga:
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="text"
                  className="input-field"
                  style={{ flex: 1, height: '36px' }}
                  placeholder="Predeterminada"
                  value={saveDir}
                  onChange={(e) => setSaveDir(e.target.value)}
                />
                <button className="btn-secondary" onClick={handleBrowseDir} style={{ height: '36px', padding: '0 10px' }}>
                  <FolderOpen size={16} />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button className="btn-secondary" onClick={onClose} disabled={isAdding}>
            Cerrar
          </button>
          <button
            className="btn-primary"
            onClick={handleAddDownloads}
            disabled={isAdding || selectedIndices.size === 0}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <Download size={16} />
            Agregar Seleccionados ({selectedIndices.size})
          </button>
        </div>
      </div>
    </div>
  );
};
