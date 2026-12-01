import React, { useState } from 'react';
import { Layers, Play, Check, X, FolderOpen, ListFilter } from 'lucide-react';
import type { DownloadQueue } from '@turboget/shared';

interface BatchDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  queues: DownloadQueue[];
  onBatchAdded: () => void;
}

export const BatchDownloadModal: React.FC<BatchDownloadModalProps> = ({
  isOpen,
  onClose,
  queues,
  onBatchAdded,
}) => {
  const [pattern, setPattern] = useState('https://example.com/gallery/img_[001-020].jpg');
  const [selectedQueueId, setSelectedQueueId] = useState(queues[0]?.id || 'default');
  const [saveDir, setSaveDir] = useState('');
  const [expandedUrls, setExpandedUrls] = useState<string[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [isExpanding, setIsExpanding] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleExpand = async () => {
    if (!pattern.trim()) return;
    setError(null);
    setIsExpanding(true);
    try {
      const urls = await (window as any).turboGetAPI.expandBatchUrls(pattern.trim());
      setExpandedUrls(urls);
      // Select all by default
      setSelectedIndices(new Set(urls.map((_: string, i: number) => i)));
    } catch (err: any) {
      setError(err?.message || 'Error al expandir el patrón de URLs');
    } finally {
      setIsExpanding(false);
    }
  };

  const handleBrowseDir = async () => {
    try {
      const selected = await (window as any).turboGetAPI.selectDirectory();
      if (selected) setSaveDir(selected);
    } catch {}
  };

  const toggleSelectAll = () => {
    if (selectedIndices.size === expandedUrls.length) {
      setSelectedIndices(new Set());
    } else {
      setSelectedIndices(new Set(expandedUrls.map((_, i) => i)));
    }
  };

  const toggleItem = (idx: number) => {
    const next = new Set(selectedIndices);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    setSelectedIndices(next);
  };

  const handleSubmit = async (startNow: boolean) => {
    if (selectedIndices.size === 0) return;
    setIsSubmitting(true);
    try {
      const urlsToAdd = expandedUrls.filter((_, idx) => selectedIndices.has(idx));
      const items = urlsToAdd.map((url) => ({
        url,
        saveDirectory: saveDir || undefined,
        connections: 8,
        queueId: selectedQueueId,
        autoStart: startNow,
      }));

      await (window as any).turboGetAPI.addBatchDownloads(items, selectedQueueId);
      onBatchAdded();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Error al agregar las descargas por lote');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '680px' }}>
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Layers size={22} color="var(--accent-color)" />
            <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Descarga por Lote (Batch Patterns)
            </h2>
          </div>
          <button className="btn-icon" onClick={onClose} title="Cerrar">
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '6px' }}>
              Patrón de URL (Usa [001-100] o [a-z]):
            </label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                className="input-field"
                style={{ flex: 1 }}
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="https://servidor.com/archivos/capitulo_[01-24].mp4"
              />
              <button
                className="btn-primary"
                onClick={handleExpand}
                disabled={isExpanding}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}
              >
                <ListFilter size={16} />
                Expandir
              </button>
            </div>
          </div>

          {error && (
            <div style={{ padding: '8px 12px', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', borderRadius: '6px', fontSize: '12px' }}>
              {error}
            </div>
          )}

          {/* Directory & Queue selector */}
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

          {/* Expanded Preview List */}
          {expandedUrls.length > 0 && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>
                  Enlaces Generados ({selectedIndices.size} / {expandedUrls.length} seleccionados)
                </span>
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  style={{ background: 'none', border: 'none', color: 'var(--accent-color)', fontSize: '12px', cursor: 'pointer' }}
                >
                  {selectedIndices.size === expandedUrls.length ? 'Deseleccionar todos' : 'Seleccionar todos'}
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
                {expandedUrls.map((url, idx) => (
                  <div
                    key={idx}
                    onClick={() => toggleItem(idx)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 10px',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      background: selectedIndices.has(idx) ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                      fontSize: '12px',
                      fontFamily: 'monospace',
                      color: selectedIndices.has(idx) ? 'var(--text-primary)' : 'var(--text-muted)',
                      borderBottom: '1px solid rgba(255, 255, 255, 0.03)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIndices.has(idx)}
                      onChange={() => toggleItem(idx)}
                      style={{ cursor: 'pointer' }}
                    />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {url}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button className="btn-secondary" onClick={onClose} disabled={isSubmitting}>
            Cancelar
          </button>
          <button
            className="btn-primary"
            onClick={() => handleSubmit(false)}
            disabled={isSubmitting || selectedIndices.size === 0}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <Check size={16} />
            Agregar a la Cola ({selectedIndices.size})
          </button>
          <button
            className="btn-primary"
            onClick={() => handleSubmit(true)}
            disabled={isSubmitting || selectedIndices.size === 0}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', background: '#10b981' }}
          >
            <Play size={16} />
            Descargar Ahora
          </button>
        </div>
      </div>
    </div>
  );
};
