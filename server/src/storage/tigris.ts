import { createHash } from 'node:crypto';
import type { Config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { presignUrl } from './sigv4.js';
import type { HeadResult, Storage } from './types.js';

type TigrisCfg = Config['tigris'];

export class TigrisStorage implements Storage {
  constructor(
    private cfg: TigrisCfg,
    private clock: () => number = () => Date.now(),
    private doFetch: typeof fetch = fetch,
  ) {}

  private target(key: string): { host: string; path: string; protocol: 'https' | 'http' } {
    const ep = new URL(this.cfg.endpoint);
    const protocol = ep.protocol === 'http:' ? 'http' : 'https';
    if (this.cfg.urlStyle === 'path') return { host: ep.host, path: `/${this.cfg.bucket}/${key}`, protocol };
    return { host: `${this.cfg.bucket}.${ep.host}`, path: `/${key}`, protocol };
  }

  private sign(method: 'GET' | 'PUT' | 'HEAD' | 'DELETE', key: string, ttl: number, extra: { headers?: Record<string, string> } = {}): string {
    const t = this.target(key);
    return presignUrl({
      method, host: t.host, path: t.path, protocol: t.protocol, signedHeaders: extra.headers,
      accessKeyId: this.cfg.accessKeyId, secretAccessKey: this.cfg.secretAccessKey, region: this.cfg.region,
      expiresSeconds: ttl, date: new Date(this.clock()),
    });
  }

  async presignPut(key: string, ttl: number) {
    const headers = { 'content-type': 'application/pdf' };
    return { url: this.sign('PUT', key, ttl, { headers }), headers, expiresAt: Math.floor(this.clock() / 1000) + ttl };
  }

  private fail(op: string, status: number): never {
    console.error(`Tigris ${op} failed with HTTP ${status}`);
    throw new HttpError(502, 'storage_error', 'ফাইল স্টোরেজে সমস্যা হয়েছে। একটু পরে আবার চেষ্টা করুন।');
  }

  async head(key: string): Promise<HeadResult | null> {
    const res = await this.doFetch(this.sign('HEAD', key, 60), { method: 'HEAD' });
    if (res.status === 404) return null;
    if (!res.ok) this.fail('HEAD', res.status);
    return { size: Number(res.headers.get('content-length') ?? NaN), etag: res.headers.get('etag') };
  }

  async readRange(key: string, start: number, length: number): Promise<Uint8Array> {
    if (length <= 0) return new Uint8Array();
    const res = await this.doFetch(this.sign('GET', key, 60), { headers: { range: `bytes=${start}-${start + length - 1}` } });
    if (res.status === 404) throw new HttpError(404, 'not_found', 'পাওয়া যায়নি।');
    if (res.status !== 206 && res.status !== 200) this.fail('GET range', res.status);
    return new Uint8Array(await res.arrayBuffer());
  }

  async sha256(key: string): Promise<{ sha256: string; size: number }> {
    const res = await this.doFetch(this.sign('GET', key, 120));
    if (res.status === 404) throw new HttpError(404, 'not_found', 'পাওয়া যায়নি।');
    if (!res.ok || !res.body) this.fail('GET', res.status);
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      hash.update(chunk);
      size += chunk.byteLength;
    }
    return { sha256: hash.digest('hex'), size };
  }

  async put(key: string, body: Uint8Array, contentType: string) {
    const url = this.sign('PUT', key, 120, { headers: { 'content-type': contentType } });
    const res = await this.doFetch(url, { method: 'PUT', body: body as unknown as BodyInit, headers: { 'content-type': contentType } });
    if (!res.ok) this.fail('PUT', res.status);
    return { etag: res.headers.get('etag') };
  }

  async get(key: string, range?: string | null): Promise<Response> {
    const res = await this.doFetch(this.sign('GET', key, 120), { headers: range ? { range } : {} });
    if (res.status === 404) throw new HttpError(404, 'not_found', 'পাওয়া যায়নি।');
    if (!res.ok && res.status !== 206 && res.status !== 416) this.fail('GET', res.status);
    return res;
  }

  async delete(key: string): Promise<void> {
    const res = await this.doFetch(this.sign('DELETE', key, 60), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) this.fail('DELETE', res.status);
  }
}
