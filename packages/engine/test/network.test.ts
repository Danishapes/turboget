import { test, describe } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { DownloadTask } from '../src/download-task.ts';
import { setProxy, parseProxyUrl } from '../src/net-support.ts';

const DATA = crypto.randomBytes(3 * 1024 * 1024 + 123);
const HASH = crypto.createHash('sha256').update(DATA).digest('hex');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tg-net-'));

function rangeHandler(req: http.IncomingMessage, res: http.ServerResponse): void {
  const m = String(req.headers.range ?? '').match(/bytes=(\d+)-(\d*)/);
  const s = m ? +m[1] : 0;
  const e = m && m[2] ? Math.min(+m[2], DATA.length - 1) : DATA.length - 1;
  res.writeHead(m ? 206 : 200, {
    'Content-Length': e - s + 1,
    'Accept-Ranges': 'bytes',
    ...(m ? { 'Content-Range': `bytes ${s}-${e}/${DATA.length}` } : {}),
  });
  res.end(DATA.subarray(s, e + 1));
}

/** Tiny passive-mode FTP server with REST support. */
function startFtp(user: string, pass: string): Promise<{ port: number; close: () => void }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((ctl) => {
    sockets.add(ctl);
    let authed = false;
    let gotUser = '';
    let rest = 0;
    let pasv: net.Server | null = null;
    let dataSock: Promise<net.Socket> | null = null;
    const send = (l: string) => ctl.write(l + '\r\n');
    send('220 mock ftp');
    let buf = '';
    ctl.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const [cmd, ...parts] = line.split(' ');
        const arg = parts.join(' ');
        switch (cmd.toUpperCase()) {
          case 'USER': gotUser = arg; send('331 password please'); break;
          case 'PASS': authed = gotUser === user && arg === pass; send(authed ? '230 ok' : '530 bad login'); break;
          case 'TYPE': send('200 binary'); break;
          case 'SIZE': send(authed && arg === '/pub/file.bin' ? `213 ${DATA.length}` : '550 no such file'); break;
          case 'REST': rest = parseInt(arg, 10); send('350 restarting'); break;
          case 'PASV': {
            pasv = net.createServer();
            dataSock = new Promise((res) => pasv!.once('connection', (s) => { sockets.add(s); res(s); }));
            pasv.listen(0, '127.0.0.1', () => {
              const p = (pasv!.address() as net.AddressInfo).port;
              send(`227 Entering Passive Mode (127,0,0,1,${p >> 8},${p & 255})`);
            });
            break;
          }
          case 'RETR': {
            if (!authed || arg !== '/pub/file.bin') { send('550 nope'); break; }
            send('150 opening');
            dataSock!.then((s) => {
              s.end(DATA.subarray(rest));
              s.on('close', () => { send('226 done'); pasv?.close(); });
            });
            break;
          }
          case 'QUIT': send('221 bye'); ctl.end(); break;
          default: send('502 unsupported');
        }
      }
    });
    ctl.on('error', () => {});
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: (server.address() as net.AddressInfo).port,
        close: () => { sockets.forEach((s) => s.destroy()); server.close(); },
      })
    )
  );
}

describe('Network features', () => {
  test('FTP download with login and integrity check', async () => {
    const ftp = await startFtp('bob', 'pw');
    const dir = tmpDir();
    try {
      const task = new DownloadTask({
        id: 'ftp1', url: `ftp://127.0.0.1:${ftp.port}/pub/file.bin`, saveDirectory: dir, tempDirectory: dir,
        auth: { username: 'bob', password: 'pw' }, hashExpected: HASH, hashAlgorithm: 'sha256',
      });
      await task.start();
      assert.strictEqual(task.status, 'completed', task.errorMessage);
      assert.strictEqual(task.filename, 'file.bin');
    } finally { ftp.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('FTP wrong password fails with a clear error', async () => {
    const ftp = await startFtp('bob', 'pw');
    const dir = tmpDir();
    try {
      const task = new DownloadTask({
        id: 'ftp2', url: `ftp://127.0.0.1:${ftp.port}/pub/file.bin`, saveDirectory: dir, tempDirectory: dir,
        auth: { username: 'bob', password: 'wrong' },
      });
      task.on('error', () => {});
      await task.start();
      assert.strictEqual(task.status, 'error');
      assert.match(task.errorMessage ?? '', /FTP/);
    } finally { ftp.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('HTTP Digest authentication (multi-connection)', async () => {
    const realm = 'turbo';
    const nonce = 'abc123';
    const H = (s: string) => crypto.createHash('md5').update(s).digest('hex');
    const server = http.createServer((req, res) => {
      const auth = req.headers.authorization ?? '';
      const f = (k: string) => auth.match(new RegExp(k + '="?([^",]+)"?'))?.[1] ?? '';
      let ok = false;
      if (auth.startsWith('Digest ')) {
        const ha1 = H(`alice:${realm}:secret`);
        const ha2 = H(`GET:${f('uri')}`);
        ok = f('response') === H(`${ha1}:${nonce}:${f('nc')}:${f('cnonce')}:auth:${ha2}`);
      }
      if (!ok) {
        res.writeHead(401, { 'WWW-Authenticate': `Digest realm="${realm}", nonce="${nonce}", qop="auth", algorithm=MD5` });
        res.end();
        return;
      }
      rangeHandler(req, res);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const dir = tmpDir();
    try {
      const task = new DownloadTask({
        id: 'dig', url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/d.bin`,
        saveDirectory: dir, tempDirectory: dir,
        auth: { username: 'alice', password: 'secret', type: 'digest' }, connectionsLimit: 4,
        hashExpected: HASH, hashAlgorithm: 'sha256',
      });
      await task.start();
      assert.strictEqual(task.status, 'completed', task.errorMessage);
    } finally { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('HTTP proxy (with credentials) carries plain HTTP downloads', async () => {
    const origin = http.createServer(rangeHandler);
    await new Promise<void>((r) => origin.listen(0, '127.0.0.1', r));
    const originPort = (origin.address() as net.AddressInfo).port;
    let viaProxy = 0;
    const proxy = http.createServer((req, res) => {
      assert.ok(String(req.url).startsWith('http://'), 'proxy must receive an absolute URI');
      assert.strictEqual(req.headers['proxy-authorization'], 'Basic ' + Buffer.from('u:p').toString('base64'));
      viaProxy++;
      const headers = { ...req.headers };
      delete headers['proxy-authorization'];
      const up = http.request(req.url!, { method: 'GET', headers }, (r) => {
        res.writeHead(r.statusCode!, r.headers);
        r.pipe(res);
      });
      up.end();
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    const dir = tmpDir();
    try {
      setProxy(parseProxyUrl(`http://u:p@127.0.0.1:${(proxy.address() as net.AddressInfo).port}`));
      const task = new DownloadTask({
        id: 'px', url: `http://127.0.0.1:${originPort}/p.bin`,
        saveDirectory: dir, tempDirectory: dir, connectionsLimit: 3, hashExpected: HASH, hashAlgorithm: 'sha256',
      });
      await task.start();
      assert.strictEqual(task.status, 'completed', task.errorMessage);
      assert.ok(viaProxy >= 3, 'all requests should go through the proxy');
    } finally {
      setProxy(null);
      origin.closeAllConnections(); origin.close(); proxy.closeAllConnections(); proxy.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('parseProxyUrl understands common formats', () => {
    assert.deepStrictEqual(parseProxyUrl('10.0.0.1:3128'), { host: '10.0.0.1', port: 3128, username: undefined, password: undefined });
    assert.strictEqual(parseProxyUrl('http=a:1;https=b:2')?.host, 'b');
    assert.strictEqual(parseProxyUrl(''), null);
  });
});
