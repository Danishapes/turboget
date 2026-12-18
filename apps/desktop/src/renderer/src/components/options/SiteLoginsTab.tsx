import React from 'react';
import type { SiteLogin } from '../../../../preload/index';

/**
 * Opciones > Inicios de sesión: user and password per site, used by downloads from that site
 * (and its subdomains) that ask for them. The saved passwords never come back to this window;
 * typing a new one replaces it.
 */
export const SiteLoginsTab: React.FC<{ value: SiteLogin[] | null; onChange: (v: SiteLogin[]) => void }> = ({ value, onChange }) => {
  if (!value) return <p className="hint">Cargando...</p>;

  const update = (id: string, patch: Partial<SiteLogin>) => onChange(value.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const add = () => onChange([...value, { id: `login-${Date.now().toString(36)}`, domain: '', username: '', password: '', isNew: true }]);

  return (
    <>
      <p className="hint" style={{ marginBottom: 8 }}>
        Para servidores que piden usuario y contraseña (por ejemplo, un FTP o la zona de descargas de tu proveedor).
        Se usan en las descargas de ese sitio y de sus subdominios. Las contraseñas se guardan cifradas en este equipo.
      </p>
      <table className="edit-table">
        <thead>
          <tr>
            <th style={{ width: '36%' }}>Sitio</th>
            <th style={{ width: '28%' }}>Usuario</th>
            <th>Contraseña</th>
            <th style={{ width: 28 }} />
          </tr>
        </thead>
        <tbody>
          {value.length === 0 && (
            <tr><td colSpan={4} className="empty">No hay inicios de sesión guardados.</td></tr>
          )}
          {value.map((l) => (
            <tr key={l.id}>
              <td><input className="field" value={l.domain} placeholder="ftp.ejemplo.com" onChange={(e) => update(l.id, { domain: e.target.value })} /></td>
              <td><input className="field" value={l.username} onChange={(e) => update(l.id, { username: e.target.value })} /></td>
              <td>
                <input
                  className="field"
                  type="password"
                  autoComplete="new-password"
                  value={l.password ?? ''}
                  placeholder={l.isNew ? '' : '•••••• (guardada)'}
                  onChange={(e) => update(l.id, { password: e.target.value })}
                />
              </td>
              <td>
                <button className="row-del" title="Quitar" onClick={() => onChange(value.filter((x) => x.id !== l.id))}>✕</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn" onClick={add}>Añadir inicio de sesión</button>
      <p className="hint" style={{ marginTop: 8 }}>
        Deja la contraseña vacía para conservar la que ya estaba guardada. Las filas nuevas sin contraseña no se guardan.
      </p>
    </>
  );
};
