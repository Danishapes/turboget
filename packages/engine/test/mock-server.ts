import * as http from 'node:http';
import * as crypto from 'node:crypto';

export interface MockServerOptions {
  port?: number;
  fileSizeBytes?: number;
}

export class MockHttpServer {
  private server: http.Server | null = null;
  public port = 0;
  public testData: Buffer;
  public testDataHash: string;
  public dropCount = 0;

  constructor(options: MockServerOptions = {}) {
    const size = options.fileSizeBytes ?? 5 * 1024 * 1024; // 5 MB default test file
    this.testData = crypto.randomBytes(size);
    this.testDataHash = crypto.createHash('sha256').update(this.testData).digest('hex');
  }

  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this.handleRequest(req, res);
      });

      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address() as { port: number };
        this.port = addr.port;
        resolve(this.port);
      });

      this.server.on('error', (err) => reject(err));
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => resolve());
      } else {
        resolve();
      }
    });
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);
    const pathname = url.pathname;

    // 1. Redirection endpoint
    if (pathname === '/redirect-1') {
      res.writeHead(302, { Location: `/redirect-2` });
      res.end();
      return;
    }
    if (pathname === '/redirect-2') {
      res.writeHead(301, { Location: `/standard-file` });
      res.end();
      return;
    }

    // 2. Basic Auth endpoint
    if (pathname === '/auth-file') {
      const authHeader = req.headers['authorization'];
      const expected = 'Basic ' + Buffer.from('turbouser:secret123').toString('base64');
      if (authHeader !== expected) {
        res.writeHead(401, {
          'WWW-Authenticate': 'Basic realm="TurboGet Test"',
          'Content-Length': '0',
        });
        res.end();
        return;
      }
    }

    // 3. Expired link endpoint
    if (pathname === '/expired-file') {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Link expired');
      return;
    }

    // 4. Server without Range support
    if (pathname === '/no-range') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': this.testData.length.toString(),
        'Content-Disposition': 'attachment; filename="no-range-file.dat"',
      });
      res.end(this.testData);
      return;
    }

    // 5. Connection drop simulation
    if (pathname === '/drop-once') {
      const range = req.headers['range'];
      if (range !== 'bytes=0-0' && this.dropCount === 0) {
        this.dropCount++;
        // Send a tiny part then violently destroy socket
        res.writeHead(206, {
          'Content-Type': 'application/octet-stream',
          'Content-Range': `bytes 0-100/${this.testData.length}`,
          'Accept-Ranges': 'bytes',
        });
        res.write(this.testData.subarray(0, 100));
        setTimeout(() => {
          req.socket.destroy();
        }, 10);
        return;
      }
    }

    // 6. Standard Range-supporting endpoint
    const rangeHeader = req.headers['range'];
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('ETag', '"turboget-test-etag-123"');
    res.setHeader('Last-Modified', 'Mon, 26 Oct 2026 00:00:00 GMT');
    res.setHeader('Content-Disposition', 'attachment; filename="turbo-test.dat"');

    if (rangeHeader) {
      // Range: bytes=start-end
      const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = parseInt(match[1], 10);
        let end = match[2] ? parseInt(match[2], 10) : this.testData.length - 1;
        if (end >= this.testData.length) {
          end = this.testData.length - 1;
        }

        const chunk = this.testData.subarray(start, end + 1);
        res.writeHead(206, {
          'Content-Type': 'application/octet-stream',
          'Content-Range': `bytes ${start}-${end}/${this.testData.length}`,
          'Content-Length': chunk.length.toString(),
        });
        res.end(chunk);
        return;
      }
    }

    // Default Full file (HTTP 200)
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': this.testData.length.toString(),
    });
    res.end(this.testData);
  }
}
