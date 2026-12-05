import * as http from 'node:http';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

/**
 * Files the browser extension hands over as bytes, because only the page can read them
 * (WhatsApp Web decrypts its media inside the tab: the URL is useless anywhere else).
 * The bridge keeps each one in a temp file and serves it at an unguessable local URL, so the
 * engine downloads it like any other HTTP file (list entry, category folder, history...).
 */
interface StagedFile {
  filePath: string;
  size: number;
  mimeType: string;
  timer: NodeJS.Timeout;
}

/** Biggest upload accepted (a WhatsApp video is at most a few hundred MB). */
const MAX_BYTES = 4 * 1024 ** 3;
/** Staged files are removed after this long, downloaded or not. */
const TTL_MS = 60 * 60 * 1000;

export class StagedFiles {
  private files = new Map<string, StagedFile>();
  private dir: string;

  constructor(dir = path.join(os.tmpdir(), 'turboget-staged')) {
    this.dir = dir;
  }

  /** POST body → temp file. Answers { id, path } (path relative to the bridge root). */
  receive(req: http.IncomingMessage, res: http.ServerResponse, mimeType: string): void {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > MAX_BYTES) {
      sendJson(res, 413, { error: 'File too large' });
      req.resume();
      return;
    }

    fs.mkdirSync(this.dir, { recursive: true });
    const id = crypto.randomBytes(16).toString('hex');
    const filePath = path.join(this.dir, `${id}.bin`);
    const out = fs.createWriteStream(filePath);
    let size = 0;
    let failed = false;

    const fail = (status: number, error: string) => {
      if (failed) return;
      failed = true;
      out.destroy();
      fs.rm(filePath, { force: true }, () => {});
      sendJson(res, status, { error });
    };

    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        fail(413, 'File too large');
        req.destroy();
      }
    });
    req.on('error', () => fail(400, 'Upload interrupted'));
    out.on('error', (e) => fail(500, e.message));
    out.on('finish', () => {
      if (failed) return;
      if (size === 0) {
        fail(400, 'Empty upload');
        return;
      }
      const timer = setTimeout(() => this.remove(id), TTL_MS);
      timer.unref();
      this.files.set(id, { filePath, size, mimeType: mimeType || 'application/octet-stream', timer });
      sendJson(res, 200, { success: true, id, path: `/api/staged/${id}`, size });
    });
    req.pipe(out);
  }

  /** GET /api/staged/<id>, with single byte-range support so the engine can split it. */
  serve(id: string, req: http.IncomingMessage, res: http.ServerResponse): void {
    const file = this.files.get(id);
    if (!file || !fs.existsSync(file.filePath)) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    const headers: Record<string, string | number> = {
      'Content-Type': file.mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    };

    let start = 0;
    let end = file.size - 1;
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers['range'] ?? '').trim());
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), file.size - 1);
      } else {
        start = Math.max(file.size - Number(range[2]), 0); // "bytes=-N": the last N bytes
      }
      if (start > end || start >= file.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${file.size}` });
        res.end();
        return;
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${file.size}`, 'Content-Length': end - start + 1 });
    } else {
      res.writeHead(200, { ...headers, 'Content-Length': file.size });
    }

    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(file.filePath, { start, end }).pipe(res);
  }

  remove(id: string): void {
    const file = this.files.get(id);
    if (!file) return;
    clearTimeout(file.timer);
    this.files.delete(id);
    fs.rm(file.filePath, { force: true }, () => {});
  }

  clear(): void {
    for (const id of [...this.files.keys()]) this.remove(id);
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
