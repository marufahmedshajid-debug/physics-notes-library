/**
 * TEST-ONLY stand-in for Tigris: a local HTTP server that speaks the small part of the S3 API this app uses
 * (PUT / GET with Range / HEAD / DELETE) and REJECTS any request whose SigV4 query signature, expiry, method or
 * signed headers do not check out. It is a stand-in: it proves the app signs consistently with the SigV4 spec
 * (the algorithm itself is pinned by test/sigv4.test.ts against AWS's published example), not that Tigris accepts it.
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { presignUrl } from '../src/storage/sigv4.js';

export interface FakeObject { body: Buffer; contentType: string; etag: string }

export class FakeS3 {
  objects = new Map<string, FakeObject>();
  log: { method: string; key: string; status: number; reason?: string }[] = [];
  endpoint = '';
  /** Set to the site's origin to answer CORS preflights and add the allow headers, like a bucket with a CORS rule. Off by default. */
  corsOrigin: string | null = null;
  private server?: http.Server;

  constructor(
    public bucket: string,
    private creds: { accessKeyId: string; secretAccessKey: string; region: string },
    /** Shared fake clock (milliseconds), so tests can move time forward without sleeping. */
    private clock: { now: number },
  ) {}

  async start() {
    this.server = http.createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    this.endpoint = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }
  async stop() { await new Promise((r) => this.server?.close(r)); this.server?.closeAllConnections(); }

  private deny(res: http.ServerResponse, method: string, key: string, reason: string, status = 403) {
    this.log.push({ method, key, status, reason });
    res.writeHead(status, { 'content-type': 'application/xml' });
    res.end(`<Error><Code>AccessDenied</Code><Message>${reason}</Message></Error>`);
  }

  private verify(req: http.IncomingMessage, url: URL): string | null {
    const q = url.searchParams;
    if (q.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256') return 'missing or wrong algorithm';
    const [akid, day, region, service, term] = (q.get('X-Amz-Credential') ?? '').split('/');
    if (akid !== this.creds.accessKeyId) return 'unknown access key';
    if (region !== this.creds.region || service !== 's3' || term !== 'aws4_request') return 'bad credential scope';
    const amzDate = q.get('X-Amz-Date') ?? '';
    const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(amzDate);
    if (!m || amzDate.slice(0, 8) !== day) return 'bad date';
    const signedAt = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
    const expires = Number(q.get('X-Amz-Expires'));
    if (!Number.isInteger(expires) || expires < 1 || expires > 604800) return 'bad expires';
    if (this.clock.now > signedAt + expires * 1000) return 'Request has expired';
    if (signedAt > this.clock.now + 15 * 60_000) return 'request date is in the future';
    const signedNames = (q.get('X-Amz-SignedHeaders') ?? '').split(';');
    if (!signedNames.includes('host')) return 'host must be signed';
    const signedHeaders: Record<string, string> = {};
    for (const n of signedNames) if (n !== 'host') signedHeaders[n] = String(req.headers[n] ?? '');
    const extra: Record<string, string> = {};
    for (const [k, v] of q) if (!k.startsWith('X-Amz-')) extra[k] = v;
    const expected = presignUrl({
      method: req.method as 'GET', host: req.headers.host!, path: decodeURIComponent(url.pathname), query: extra, signedHeaders,
      accessKeyId: this.creds.accessKeyId, secretAccessKey: this.creds.secretAccessKey, region, expiresSeconds: expires, date: new Date(signedAt), protocol: 'http',
    });
    const want = new URL(expected).searchParams.get('X-Amz-Signature');
    return want === q.get('X-Amz-Signature') ? null : 'SignatureDoesNotMatch';
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url!, `http://${req.headers.host}`);
    const prefix = `/${this.bucket}/`;
    const method = req.method!;
    if (this.corsOrigin) {
      res.setHeader('access-control-allow-origin', this.corsOrigin);
      res.setHeader('access-control-expose-headers', 'etag, content-range, accept-ranges, content-length');
      if (method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-methods': 'GET, HEAD, PUT',
          'access-control-allow-headers': String(req.headers['access-control-request-headers'] ?? '*'),
          'access-control-max-age': '3600',
        });
        return void res.end();
      }
    }
    if (!url.pathname.startsWith(prefix)) return this.deny(res, method, url.pathname, 'wrong bucket', 404);
    const key = decodeURIComponent(url.pathname.slice(prefix.length));
    const bad = this.verify(req, url);
    if (bad) return this.deny(res, method, key, bad);

    if (method === 'PUT') {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = Buffer.concat(chunks);
      const etag = `"${createHash('md5').update(body).digest('hex')}"`;
      this.objects.set(key, { body, contentType: String(req.headers['content-type'] ?? ''), etag });
      this.log.push({ method, key, status: 200 });
      res.writeHead(200, { etag });
      return res.end();
    }
    if (method === 'DELETE') {
      this.objects.delete(key);
      this.log.push({ method, key, status: 204 });
      res.writeHead(204);
      return res.end();
    }
    const obj = this.objects.get(key);
    if (!obj) {
      this.log.push({ method, key, status: 404 });
      res.writeHead(404, { 'content-type': 'application/xml' });
      return res.end('<Error><Code>NoSuchKey</Code></Error>');
    }
    const headers: Record<string, string> = {
      'content-type': url.searchParams.get('response-content-type') ?? obj.contentType,
      etag: obj.etag,
      'accept-ranges': 'bytes',
    };
    const cd = url.searchParams.get('response-content-disposition');
    if (cd) headers['content-disposition'] = cd;
    let status = 200;
    let body = obj.body;
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (range && method === 'GET') {
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : obj.body.length - 1, obj.body.length - 1);
      body = obj.body.subarray(start, end + 1);
      status = 206;
      headers['content-range'] = `bytes ${start}-${end}/${obj.body.length}`;
    }
    headers['content-length'] = String(body.length);
    this.log.push({ method, key, status });
    res.writeHead(status, headers);
    res.end(method === 'HEAD' ? undefined : body);
  }
}
