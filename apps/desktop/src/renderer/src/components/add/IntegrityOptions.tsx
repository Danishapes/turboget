import React, { useState } from 'react';
import type { HashAlgorithm } from '@turboget/shared';
import { looksLikeUrl } from '../../utils/formatters';

const BY_LENGTH: Record<number, { algorithm: HashAlgorithm; label: string }> = {
  32: { algorithm: 'md5', label: 'MD5' },
  40: { algorithm: 'sha1', label: 'SHA-1' },
  64: { algorithm: 'sha256', label: 'SHA-256' },
};

export interface IntegrityInput {
  hash: string;
  mirrors: string;
}

export interface ParsedIntegrity {
  hashExpected?: string;
  hashAlgorithm?: HashAlgorithm;
  /** Name shown to the user ("SHA-256"). */
  hashLabel?: string;
  mirrors: string[];
  hashError?: string;
  mirrorsError?: string;
}

/**
 * Reads what the user pasted. The algorithm comes from the length of the hash, and prefixes
 * such as "SHA256:" or spaces copied from a web page are ignored.
 */
export function parseIntegrity(input: IntegrityInput): ParsedIntegrity {
  const out: ParsedIntegrity = { mirrors: [] };

  const raw = input.hash.trim().replace(/^(md5|sha-?1|sha-?256)\s*[:=]?\s*/i, '').replace(/\s+/g, '').toLowerCase();
  if (raw) {
    const kind = BY_LENGTH[raw.length];
    if (!/^[0-9a-f]+$/.test(raw) || !kind) {
      out.hashError = 'Pega un hash MD5 (32 caracteres), SHA-1 (40) o SHA-256 (64), en hexadecimal.';
    } else {
      out.hashExpected = raw;
      out.hashAlgorithm = kind.algorithm;
      out.hashLabel = kind.label;
    }
  }

  const lines = input.mirrors.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bad = lines.filter((l) => !looksLikeUrl(l));
  if (bad.length) out.mirrorsError = `No es una dirección válida: ${bad[0]}`;
  else out.mirrors = lines;
  return out;
}

/** Optional section of "Información de la descarga": checksum to verify and backup servers. */
export const IntegrityOptions: React.FC<{
  value: IntegrityInput;
  onChange: (v: IntegrityInput) => void;
}> = ({ value, onChange }) => {
  const [open, setOpen] = useState(Boolean(value.hash || value.mirrors));
  const parsed = parseIntegrity(value);

  return (
    <div className="group" style={{ marginTop: 12 }}>
      <span className="group-title">
        <button
          className="btn-icon"
          style={{ width: 'auto', height: 'auto', padding: '0 2px', gap: 4 }}
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          {open ? '▾' : '▸'} Verificación y servidores espejo (opcional)
        </button>
      </span>
      {!open ? (
        <p className="hint" style={{ marginBottom: 6 }}>
          {parsed.hashLabel ? `Se comprobará el ${parsed.hashLabel} al terminar. ` : ''}
          {parsed.mirrors.length ? `${parsed.mirrors.length} espejo(s) de respaldo.` : ''}
          {!parsed.hashLabel && !parsed.mirrors.length ? 'Comprueba el archivo con su hash o añade servidores de respaldo.' : ''}
        </p>
      ) : (
        <>
          <div className="form-row stack">
            <label>Hash esperado (MD5, SHA-1 o SHA-256):</label>
            <input
              className="field"
              value={value.hash}
              spellCheck={false}
              placeholder="Pega aquí el hash que publica la web de descarga"
              onChange={(e) => onChange({ ...value, hash: e.target.value })}
            />
            {parsed.hashError ? (
              <span className="error-text">{parsed.hashError}</span>
            ) : parsed.hashLabel ? (
              <span className="hint">{parsed.hashLabel}: se comprobará al terminar y, si no coincide, la descarga se marcará con error.</span>
            ) : null}
          </div>
          <div className="form-row stack">
            <label>Servidores espejo (una dirección por línea):</label>
            <textarea
              className="field"
              rows={3}
              value={value.mirrors}
              spellCheck={false}
              placeholder="https://espejo.ejemplo.com/archivo.zip"
              onChange={(e) => onChange({ ...value, mirrors: e.target.value })}
            />
            {parsed.mirrorsError ? (
              <span className="error-text">{parsed.mirrorsError}</span>
            ) : (
              <span className="hint">Si el servidor principal no responde, TurboGet descarga desde el primer espejo que funcione.</span>
            )}
          </div>
        </>
      )}
    </div>
  );
};
