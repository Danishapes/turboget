import React from 'react';
import {
  Plus, Play, Square, OctagonX, Trash2, ListX, Settings, Clock, ListVideo, ListMinus, Globe, Layers,
} from 'lucide-react';

export interface ToolbarProps {
  hasSelection: boolean;
  canResume: boolean;
  canStop: boolean;
  speedText: string;
  /** Shown at the right end, before the speed (the search box). */
  search?: React.ReactNode;
  onAdd: () => void;
  onResume: () => void;
  onStop: () => void;
  onStopAll: () => void;
  onDelete: () => void;
  onDeleteCompleted: () => void;
  onOptions: () => void;
  onScheduler: () => void;
  onStartQueue: () => void;
  onStopQueue: () => void;
  onGrabber: () => void;
  onBatch: () => void;
  onBrowser: () => void;
}

const Btn: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; title?: string }> = ({
  icon, label, onClick, disabled, title,
}) => (
  <button className="tool-btn" onClick={onClick} disabled={disabled} title={title ?? label}>
    {icon}
    <span>{label}</span>
  </button>
);

export const Toolbar: React.FC<ToolbarProps> = (p) => (
  <div className="toolbar">
    <Btn icon={<Plus size={24} color="#1f9d3a" strokeWidth={3} />} label="Añadir URL" onClick={p.onAdd} />
    <Btn icon={<Play size={24} color="#1f9d3a" fill="#1f9d3a" />} label="Reanudar" onClick={p.onResume} disabled={!p.canResume} />
    <Btn icon={<Square size={22} color="#d03a2c" fill="#d03a2c" />} label="Detener" onClick={p.onStop} disabled={!p.canStop} />
    <Btn icon={<OctagonX size={24} color="#d03a2c" />} label="Detener todo" onClick={p.onStopAll} />
    <div className="tool-sep" />
    <Btn icon={<Trash2 size={24} style={{ color: 'var(--icon-neutral)' }} />} label="Eliminar" onClick={p.onDelete} disabled={!p.hasSelection} />
    <Btn icon={<ListX size={24} style={{ color: 'var(--icon-neutral)' }} />} label="Elim. completadas" onClick={p.onDeleteCompleted} />
    <div className="tool-sep" />
    <Btn icon={<Settings size={24} color="#4a6b8f" />} label="Opciones" onClick={p.onOptions} />
    <Btn icon={<Clock size={24} color="#4a6b8f" />} label="Programador" onClick={p.onScheduler} />
    <Btn icon={<ListVideo size={24} color="#1f78d1" />} label="Iniciar cola" onClick={p.onStartQueue} />
    <Btn icon={<ListMinus size={24} color="#d08a1a" />} label="Detener cola" onClick={p.onStopQueue} />
    <div className="tool-sep" />
    <Btn icon={<Layers size={24} color="#7a4fb5" />} label="Lote" onClick={p.onBatch} title="Descarga por lotes (patrón con rangos)" />
    <Btn icon={<Globe size={24} color="#1f78d1" />} label="Grabber" onClick={p.onGrabber} title="Site Grabber" />
    <Btn icon={<Globe size={24} color="#e07b00" />} label="Navegador" onClick={p.onBrowser} title="Integración con el navegador" />
    <div className="toolbar-spacer" />
    {p.search}
    <div className="speed-box">{p.speedText}</div>
  </div>
);
