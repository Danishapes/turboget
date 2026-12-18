/**
 * Download lists in and out of TurboGet. Pure functions (no Electron) so they can be tested.
 *  - .json: TurboGet's own export (keeps name, folder, description, hash and mirrors)
 *  - .ef2:  the export format of classic download managers (one block per link)
 *  - .txt:  any text; every http(s)/ftp address in it becomes a download
 */

export interface ListEntry {
  url: string;
  filename?: string;
  savePath?: string;
  description?: string;
  referer?: string;
  userAgent?: string;
  cookies?: string;
  mirrors?: string[];
  hashExpected?: string;
  hashAlgorithm?: 'md5' | 'sha1' | 'sha256';
}

export type ListFormat = 'json' | 'ef2' | 'txt';

/** What gets exported for each download. */
export interface ExportItem {
  url: string;
  filename?: string;
  savePath?: string;
  description?: string;
  mirrors?: string[];
  hashExpected?: string;
  hashAlgorithm?: 'md5' | 'sha1' | 'sha256';
  status?: string;
  totalBytes?: number;
}

const URL_RE = /(?:https?|ftp):\/\/[^\s"'<>()[\]{}]+/gi;

function isUrl(s: string): boolean {
  return /^(https?|ftp):\/\/\S+$/i.test(s);
}

/** Trailing punctuation copied from a sentence is not part of the address. */
function cleanUrl(u: string): string {
  return u.replace(/[.,;:!?]+$/, '');
}

function dedupe(entries: ListEntry[]): ListEntry[] {
  const seen = new Set<string>();
  return entries.filter((e) => {
    if (seen.has(e.url)) return false;
    seen.add(e.url);
    return true;
  });
}

export function detectFormat(text: string, fileName = ''): ListFormat {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.ef2')) return 'ef2';
  const t = text.trimStart();
  if (t.startsWith('{') && t.includes('"downloads"')) return 'json';
  if (/^<\s*\r?\n\s*(https?|ftp):\/\//i.test(t)) return 'ef2';
  return 'txt';
}

export function parseTextList(text: string): ListEntry[] {
  return dedupe((text.match(URL_RE) ?? []).map((u) => ({ url: cleanUrl(u) })));
}

/** Blocks of "<", the address, optional "name: value" lines and ">". */
export function parseEf2(text: string): ListEntry[] {
  const out: ListEntry[] = [];
  let cur: ListEntry | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '<') {
      cur = null;
      continue;
    }
    if (line === '>') {
      if (cur) out.push(cur);
      cur = null;
      continue;
    }
    if (!cur) {
      if (isUrl(line)) cur = { url: line };
      continue;
    }
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (!value) continue;
    if (key === 'referer') cur.referer = value;
    else if (key === 'user-agent') cur.userAgent = value;
    else if (key === 'cookie') cur.cookies = value;
    else if (key === 'filename') cur.filename = value;
  }
  if (cur) out.push(cur); // file cut before the closing ">"
  return dedupe(out);
}

export function parseTurboGetJson(text: string): ListEntry[] {
  const data = JSON.parse(text) as { downloads?: unknown };
  if (!data || !Array.isArray(data.downloads)) throw new Error('No es una lista exportada por TurboGet');
  const out: ListEntry[] = [];
  for (const d of data.downloads as Array<Record<string, unknown>>) {
    const url = typeof d.url === 'string' ? d.url : '';
    if (!isUrl(url)) continue;
    const str = (k: string) => (typeof d[k] === 'string' && d[k] ? (d[k] as string) : undefined);
    const algo = str('hashAlgorithm');
    out.push({
      url,
      filename: str('filename'),
      savePath: str('savePath'),
      description: str('description'),
      mirrors: Array.isArray(d.mirrors) ? (d.mirrors as unknown[]).filter((m): m is string => typeof m === 'string' && isUrl(m)) : undefined,
      hashExpected: str('hashExpected'),
      hashAlgorithm: algo === 'md5' || algo === 'sha1' || algo === 'sha256' ? algo : undefined,
    });
  }
  return dedupe(out);
}

export function parseDownloadList(text: string, fileName = ''): ListEntry[] {
  const format = detectFormat(text, fileName);
  if (format === 'json') return parseTurboGetJson(text);
  if (format === 'ef2') return parseEf2(text);
  return parseTextList(text);
}

export function formatDownloadList(items: ExportItem[], format: ListFormat, appVersion = ''): string {
  if (format === 'txt') return items.map((i) => i.url).join('\r\n') + '\r\n';
  if (format === 'ef2') return items.map((i) => `<\r\n${i.url}\r\n>\r\n`).join('');
  return JSON.stringify(
    {
      app: 'TurboGet',
      version: appVersion,
      exportedAt: new Date().toISOString(),
      downloads: items.map((i) => ({
        url: i.url,
        filename: i.filename,
        savePath: i.savePath,
        description: i.description,
        mirrors: i.mirrors?.length ? i.mirrors : undefined,
        hashExpected: i.hashExpected,
        hashAlgorithm: i.hashAlgorithm,
        status: i.status,
        totalBytes: i.totalBytes || undefined,
      })),
    },
    null,
    2
  );
}
