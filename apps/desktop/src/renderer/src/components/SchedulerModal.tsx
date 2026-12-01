import React, { useState } from 'react';
import { Calendar, Clock, Power, Shield, X, Check, Play, Pause } from 'lucide-react';
import type { DownloadQueue } from '@turboget/shared';

interface SchedulerModalProps {
  isOpen: boolean;
  onClose: () => void;
  queues: DownloadQueue[];
  onUpdateQueue: (queueId: string, updates: Partial<DownloadQueue>) => Promise<void>;
  onStartQueue: (queueId: string) => Promise<void>;
  onPauseQueue: (queueId: string) => Promise<void>;
}

export const SchedulerModal: React.FC<SchedulerModalProps> = ({
  isOpen,
  onClose,
  queues,
  onUpdateQueue,
  onStartQueue,
  onPauseQueue,
}) => {
  const [selectedQueueId, setSelectedQueueId] = useState<string>(queues[0]?.id || 'sync');
  const activeQueue = queues.find((q) => q.id === selectedQueueId) || queues[0];

  const [startTime, setStartTime] = useState(activeQueue?.scheduleStartTime || '02:00');
  const [stopTime, setStopTime] = useState(activeQueue?.scheduleStopTime || '07:00');
  const [selectedDays, setSelectedDays] = useState<string[]>(activeQueue?.scheduleDays || ['1', '2', '3', '4', '5']);
  const [maxConcurrent, setMaxConcurrent] = useState<number>(activeQueue?.maxConcurrentDownloads || 1);
  const [onCompleteAction, setOnCompleteAction] = useState<string>(activeQueue?.onCompleteAction || 'none');
  const [onCompleteCommand, setOnCompleteCommand] = useState<string>(activeQueue?.onCompleteCommand || '');
  const [isSaved, setIsSaved] = useState(false);

  if (!isOpen || !activeQueue) return null;

  const daysList = [
    { id: '1', label: 'Lun' },
    { id: '2', label: 'Mar' },
    { id: '3', label: 'Mié' },
    { id: '4', label: 'Jue' },
    { id: '5', label: 'Vie' },
    { id: '6', label: 'Sáb' },
    { id: '0', label: 'Dom' },
  ];

  const toggleDay = (dayId: string) => {
    if (selectedDays.includes(dayId)) {
      setSelectedDays(selectedDays.filter((d) => d !== dayId));
    } else {
      setSelectedDays([...selectedDays, dayId]);
    }
  };

  const handleSave = async () => {
    await onUpdateQueue(selectedQueueId, {
      scheduleStartTime: startTime,
      scheduleStopTime: stopTime,
      scheduleDays: selectedDays,
      maxConcurrentDownloads: maxConcurrent,
      onCompleteAction: onCompleteAction as any,
      onCompleteCommand: onCompleteCommand,
    });
    setIsSaved(true);
    setTimeout(() => {
      setIsSaved(false);
      onClose();
    }, 800);
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '640px' }}>
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Clock size={22} color="var(--accent-color)" />
            <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Programador y Automatización de Colas
            </h2>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          {/* Queue Selector */}
          <div className="form-group">
            <label className="form-label">Seleccionar Cola de Descarga</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <select
                className="form-control"
                style={{ flex: 1 }}
                value={selectedQueueId}
                onChange={(e) => {
                  const qId = e.target.value;
                  setSelectedQueueId(qId);
                  const q = queues.find((item) => item.id === qId);
                  if (q) {
                    setStartTime(q.scheduleStartTime || '02:00');
                    setStopTime(q.scheduleStopTime || '07:00');
                    setSelectedDays(q.scheduleDays || ['1', '2', '3', '4', '5']);
                    setMaxConcurrent(q.maxConcurrentDownloads || 1);
                    setOnCompleteAction(q.onCompleteAction || 'none');
                    setOnCompleteCommand(q.onCompleteCommand || '');
                  }
                }}
              >
                {queues.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.name} ({q.isActive ? 'Activa ▶' : 'Pausada ⏸'})
                  </option>
                ))}
              </select>
              {activeQueue.isActive ? (
                <button
                  className="btn btn-secondary"
                  style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
                  onClick={() => onPauseQueue(activeQueue.id)}
                >
                  <Pause size={14} /> Pausar Cola
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
                  onClick={() => onStartQueue(activeQueue.id)}
                >
                  <Play size={14} /> Iniciar Cola
                </button>
              )}
            </div>
          </div>

          {/* Time Schedule Section */}
          <div style={{ background: 'var(--bg-tertiary)', padding: '14px', borderRadius: '8px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
              <Calendar size={16} color="var(--accent-color)" />
              <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}>
                Horario de Descarga Programada
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
              <div>
                <label className="form-label" style={{ fontSize: '12px' }}>Hora de Inicio (HH:MM)</label>
                <input
                  type="time"
                  className="form-control"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              </div>
              <div>
                <label className="form-label" style={{ fontSize: '12px' }}>Hora de Detención (HH:MM)</label>
                <input
                  type="time"
                  className="form-control"
                  value={stopTime}
                  onChange={(e) => setStopTime(e.target.value)}
                />
              </div>
            </div>

            {/* Days of week */}
            <div>
              <label className="form-label" style={{ fontSize: '12px' }}>Días de ejecución activa</label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {daysList.map((day) => {
                  const isChecked = selectedDays.includes(day.id);
                  return (
                    <button
                      key={day.id}
                      type="button"
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: isChecked ? '1px solid var(--accent-color)' : '1px solid var(--border-color)',
                        background: isChecked ? 'var(--accent-color)' : 'var(--bg-secondary)',
                        color: isChecked ? '#fff' : 'var(--text-secondary)',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                      onClick={() => toggleDay(day.id)}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Concurrency in Queue */}
          <div className="form-group">
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <label className="form-label">Descargas simultáneas en esta cola</label>
              <span style={{ fontWeight: 600, color: 'var(--accent-color)', fontSize: '13px' }}>
                {maxConcurrent} {maxConcurrent === 1 ? 'descarga secuencial' : 'descargas paralelas'}
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              value={maxConcurrent}
              onChange={(e) => setMaxConcurrent(Number(e.target.value))}
              style={{ width: '100%', accentColor: 'var(--accent-color)' }}
            />
          </div>

          {/* On-Complete Power Actions */}
          <div style={{ background: 'var(--bg-tertiary)', padding: '14px', borderRadius: '8px', marginTop: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
              <Power size={16} color="#ef4444" />
              <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}>
                Acciones al Completar Toda la Cola
              </span>
            </div>

            <div className="form-group">
              <select
                className="form-control"
                value={onCompleteAction}
                onChange={(e) => setOnCompleteAction(e.target.value)}
              >
                <option value="none">No hacer nada (Mantener equipo encendido)</option>
                <option value="shutdown">Apagar el equipo (Shutdown)</option>
                <option value="sleep">Suspender el equipo (Sleep / Standby)</option>
                <option value="hibernate">Hibernar el equipo (Guardar a disco)</option>
                <option value="exit">Cerrar aplicación TurboGet</option>
                <option value="run_command">Ejecutar comando antivirus o script personalizado</option>
              </select>
            </div>

            {onCompleteAction === 'run_command' && (
              <div className="form-group" style={{ marginTop: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                  <Shield size={14} color="var(--accent-color)" />
                  <label className="form-label" style={{ fontSize: '12px', margin: 0 }}>
                    Línea de comando a ejecutar
                  </label>
                </div>
                <input
                  type="text"
                  className="form-control"
                  placeholder={
                    (window as any).turboGetAPI?.platform === 'win32' || !(window as any).turboGetAPI?.platform
                      ? 'C:\\Antivirus\\scan.exe /file %FILE%'
                      : 'clamscan %FILE%'
                  }
                  value={onCompleteCommand}
                  onChange={(e) => setOnCompleteCommand(e.target.value)}
                />
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginTop: '4px' }}>
                  Variables disponibles: <code>%FILE%</code> (Ruta completa), <code>%DIR%</code> (Carpeta), <code>%NAME%</code> (Nombre).
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            onClick={handleSave}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            {isSaved ? <Check size={16} /> : null}
            {isSaved ? 'Guardado' : 'Guardar Configuración'}
          </button>
        </div>
      </div>
    </div>
  );
};
