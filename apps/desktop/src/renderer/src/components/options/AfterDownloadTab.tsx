import React from 'react';
import type { AppSettings } from '../../../../preload/index';
import { api } from '../../api';
import { playCompleteSound } from '../../utils/sounds';

/** Scans each file with Microsoft Defender; it exits with an error when it finds a threat. */
const DEFENDER_COMMAND = '"%ProgramFiles%\\Windows Defender\\MpCmdRun.exe" -Scan -ScanType 3 -File %FILE%';
const CLAMAV_COMMAND = 'clamscan --no-summary %FILE%';

/** Opciones > Al terminar: sound and a command (e.g. antivirus) run on every finished file. */
export const AfterDownloadTab: React.FC<{
  s: AppSettings;
  set: <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => void;
}> = ({ s, set }) => {
  const windows = api.platform === 'win32';
  return (
    <>
      <div className="group" style={{ marginTop: 6 }}>
        <span className="group-title">Sonido</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <label className="check" style={{ flex: 1 }}>
            <input type="checkbox" checked={s.soundOnComplete} onChange={(e) => set('soundOnComplete', e.target.checked)} />
            Reproducir un sonido al terminar o fallar una descarga
          </label>
          <button className="btn" style={{ marginBottom: 6 }} onClick={playCompleteSound}>Probar</button>
        </div>
      </div>

      <div className="group">
        <span className="group-title">Antivirus o comando</span>
        <label className="check">
          <input type="checkbox" checked={s.runAfterDownload} onChange={(e) => set('runAfterDownload', e.target.checked)} />
          Ejecutar este comando con cada archivo descargado
        </label>
        <div className="form-row stack">
          <input
            className="field"
            disabled={!s.runAfterDownload}
            value={s.afterDownloadCommand}
            placeholder={windows ? 'C:\\Antivirus\\scan.exe %FILE%' : 'clamscan %FILE%'}
            spellCheck={false}
            onChange={(e) => set('afterDownloadCommand', e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          {windows ? (
            <button
              className="btn"
              disabled={!s.runAfterDownload}
              onClick={() => set('afterDownloadCommand', DEFENDER_COMMAND)}
            >
              Usar Microsoft Defender
            </button>
          ) : (
            <button className="btn" disabled={!s.runAfterDownload} onClick={() => set('afterDownloadCommand', CLAMAV_COMMAND)}>
              Usar ClamAV
            </button>
          )}
        </div>
        <p className="hint">
          Variables: %FILE% (ruta completa), %DIR% (carpeta) y %NAME% (nombre del archivo). Si el comando
          termina con error (un antivirus lo hace cuando encuentra una amenaza), TurboGet muestra un aviso.
        </p>
      </div>
    </>
  );
};
