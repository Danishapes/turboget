/** Pure helpers for Opciones > Inicios de sesión (no Electron, so they can be tested). */

/** "https://www.example.com/x" or "Example.com." -> "example.com"; keeps other subdomains. */
export function normalizeDomain(input: string): string {
  let d = input.trim().toLowerCase();
  try {
    if (/^[a-z]+:\/\//.test(d)) d = new URL(d).hostname;
  } catch {}
  return d.replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '').replace(/^www\./, '');
}

/** The saved login whose domain is the URL's host or a parent of it (the most specific wins). */
export function matchLogin<T extends { domain: string }>(list: T[], url: string): T | undefined {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  return list
    .filter((l) => l.domain && (host === l.domain || host.endsWith('.' + l.domain)))
    .sort((a, b) => b.domain.length - a.domain.length)[0];
}
