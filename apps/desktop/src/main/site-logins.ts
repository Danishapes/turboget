import * as fs from 'node:fs';
import * as path from 'node:path';
import { ipcMain, safeStorage } from 'electron';
import { matchLogin, normalizeDomain } from './site-match.ts';

/**
 * Saved user/password per site (Opciones > Inicios de sesión). They are used for downloads
 * from that site (and its subdomains) that do not bring their own credentials.
 * Passwords are encrypted with the system's secure storage (DPAPI on Windows, the keyring
 * on Linux) and never travel back to the window.
 */
interface StoredLogin {
  id: string;
  domain: string;
  username: string;
  /** base64 of the encrypted password, or of the plain text when no secure storage exists. */
  secret: string;
  encrypted: boolean;
}

/** What the window sees: everything but the password. */
export interface SiteLoginView {
  id: string;
  domain: string;
  username: string;
}

/** What the window sends back: a password only when it was typed again. */
export interface SiteLoginEdit extends SiteLoginView {
  password?: string;
}

let file = '';
let logins: StoredLogin[] = [];

function encode(password: string): { secret: string; encrypted: boolean } {
  if (safeStorage.isEncryptionAvailable()) {
    return { secret: safeStorage.encryptString(password).toString('base64'), encrypted: true };
  }
  return { secret: Buffer.from(password, 'utf-8').toString('base64'), encrypted: false };
}

function decode(l: StoredLogin): string {
  const buf = Buffer.from(l.secret, 'base64');
  return l.encrypted ? safeStorage.decryptString(buf) : buf.toString('utf-8');
}

function save(): void {
  fs.writeFileSync(file, JSON.stringify(logins, null, 2), 'utf-8');
}

export function siteLoginFor(url: string): { username: string; password: string } | undefined {
  const l = matchLogin(logins, url);
  if (!l) return undefined;
  try {
    return { username: l.username, password: decode(l) };
  } catch {
    return undefined; // encrypted on another user account or machine
  }
}

export function setupSiteLogins(userDataDir: string, log: (msg: string) => void): void {
  file = path.join(userDataDir, 'site-logins.json');
  try {
    logins = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!Array.isArray(logins)) logins = [];
  } catch {
    logins = [];
  }

  ipcMain.handle('turboget:get-site-logins', (): SiteLoginView[] =>
    logins.map(({ id, domain, username }) => ({ id, domain, username }))
  );

  ipcMain.handle('turboget:save-site-logins', (_e, edits: SiteLoginEdit[]) => {
    const before = new Map(logins.map((l) => [l.id, l]));
    const next: StoredLogin[] = [];
    for (const e of Array.isArray(edits) ? edits : []) {
      const domain = normalizeDomain(String(e.domain ?? ''));
      const username = String(e.username ?? '').trim();
      if (!domain || !username) continue;
      const old = before.get(e.id);
      if (e.password !== undefined && e.password !== '') {
        next.push({ id: e.id, domain, username, ...encode(e.password) });
      } else if (old) {
        next.push({ ...old, domain, username }); // password unchanged
      }
      // a new entry without a password is dropped
    }
    logins = next;
    save();
    log(`Inicios de sesión guardados: ${logins.length}`);
    return true;
  });
}
