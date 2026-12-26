import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { createAdmin } from '../src/auth/admin.js';
import { loadConfig, type Config } from '../src/config.js';
import { createDb, type Db, type DbOptions } from '../src/db.js';
import type { Deps } from '../src/deps.js';
import { migrate } from '../src/migrate.js';
import { TigrisStorage } from '../src/storage/tigris.js';
import { FakeS3 } from './fake-s3.js';
import { createTestPool, type TestPool } from './pgwire.js';

export const BASE = 'https://notes.test';
export const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));

export interface Reply { status: number; json: any; text: string; headers: Headers; bytes: Buffer }

export class Client {
  cookies = new Map<string, string>();
  constructor(private app: (r: Request) => Promise<Response>, private ip = '203.0.113.7') {}

  async call(method: string, path: string, opts: { json?: unknown; body?: BodyInit; headers?: Record<string, string>; origin?: string | null } = {}): Promise<Reply> {
    const headers: Record<string, string> = { 'x-forwarded-for': this.ip, ...opts.headers };
    if (method !== 'GET' && method !== 'HEAD' && opts.origin !== null) headers.origin = opts.origin ?? BASE;
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    let body = opts.body;
    if (opts.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.json); }
    const res = await this.app(new Request(BASE + path, { method, headers, body, redirect: 'manual' }));
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(';');
      const i = pair!.indexOf('=');
      const name = pair!.slice(0, i), value = pair!.slice(i + 1);
      if (!value || /max-age=0/i.test(sc)) this.cookies.delete(name); else this.cookies.set(name, value);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    const text = bytes.toString('utf8');
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json: parsed, text, headers: res.headers, bytes };
  }
  get = (p: string, o?: Parameters<Client['call']>[2]) => this.call('GET', p, o);
  post = (p: string, json?: unknown, o: Parameters<Client['call']>[2] = {}) => this.call('POST', p, { json: json ?? {}, ...o });
  patch = (p: string, json: unknown) => this.call('PATCH', p, { json });
  put = (p: string, json?: unknown) => this.call('PUT', p, json === undefined ? {} : { json });
  del = (p: string) => this.call('DELETE', p);

  /** Signs an administrator in through the real login route (the session cookie is kept). */
  adminLogin(email: string, password = ADMIN_PASSWORD) { return this.post('/api/admin-auth/login', { email, password }); }
}

export const ADMIN_PASSWORD = 'correct-horse-battery-9';

export interface Harness {
  cfg: Config; deps: Deps; db: Db; pool: TestPool; s3: FakeS3; clock: { now: number };
  /** Calls the fake Turnstile verification received so far (one entry per siteverify request). */
  captchaCalls: { token: string; ip: string }[];
  client(ip?: string): Client;
  /** A signed-in administrator (created like `npm run admin -- create`, then logged in through the real login route). */
  admin(email?: string, ip?: string): Promise<Client>;
  /** A visitor with no account (all there is to a student). */
  visitor(ip?: string): Client;
  seedTaxonomy(): Promise<{ yearId: number; subjectId: number; chapterId: number }>;
  close(): Promise<void>;
  sql: Db['query'];
}

export async function setup(opts: { env?: Record<string, string>; dbOptions?: Partial<DbOptions>; startMs?: number } = {}): Promise<Harness> {
  const name = `pn_${randomBytes(5).toString('hex')}`;
  const admin = createTestPool({ database: 'postgres' });
  const ac = await admin.connect();
  await ac.query(`CREATE DATABASE ${name}`);
  ac.release();
  await admin.end();

  const pool = createTestPool({ database: name });
  await migrate(pool, MIGRATIONS, () => {});
  const clock = { now: opts.startMs ?? Date.now() };
  const creds = { accessKeyId: 'AKIATESTKEY0000', secretAccessKey: 'test/secret/KEY+0123456789abcdefghij', region: 'auto' };
  const s3 = new FakeS3('test-bucket', creds, clock);
  await s3.start();
  const cfg = loadConfig({
    DATABASE_URL: 'postgresql://unused', SITE_URL: BASE, APP_SECRET: 'unit-test-secret-unit-test-secret-0123456789',
    TURNSTILE_SITE_KEY: 'site-key-test', TURNSTILE_SECRET_KEY: 'secret-key-test',
    TIGRIS_BUCKET: 'test-bucket', TIGRIS_ACCESS_KEY_ID: creds.accessKeyId, TIGRIS_SECRET_ACCESS_KEY: creds.secretAccessKey,
    TIGRIS_ENDPOINT: s3.endpoint, TIGRIS_URL_STYLE: 'path', ENVIRONMENT: 'test', ...opts.env,
  });
  const db = createDb(pool, { sleep: async () => {}, ...opts.dbOptions });
  const captchaCalls: Harness['captchaCalls'] = [];
  const fakeFetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.startsWith('https://challenges.cloudflare.com/')) {
      captchaCalls.push({ token: init.body.get('response'), ip: init.body.get('remoteip') });
      return new Response(JSON.stringify({ success: init.body.get('response') === 'good-token' }));
    }
    return fetch(input, init);
  }) as typeof fetch;
  const storage = new TigrisStorage(cfg.tigris, () => clock.now);
  const deps: Deps = { cfg, db, clock: () => clock.now, fetch: fakeFetch, storage };
  const app = createApp(deps);

  let n = 0;
  const h: Harness = {
    cfg, deps, db, pool, s3, clock, captchaCalls, sql: db.query.bind(db),
    client: (ip) => new Client(app, ip ?? `198.51.100.${++n}`),
    visitor: (ip) => h.client(ip),
    async admin(email = `admin${++n}@example.com`, ip) {
      await createAdmin(db, { email, name: 'পরীক্ষামূলক অ্যাডমিন', password: ADMIN_PASSWORD }, Math.floor(clock.now / 1000));
      const c = h.client(ip);
      const r = await c.adminLogin(email);
      if (r.status !== 200) throw new Error(`admin login failed: ${r.text}`);
      return c;
    },
    async seedTaxonomy() {
      const s = await db.query<{ id: number }>(`INSERT INTO subjects (academic_year_id, name, sort_order, search_text) VALUES (2, 'কোয়ান্টাম মেকানিক্স', 1, 'কোয়ান্টাম মেকানিক্স') RETURNING id`);
      const c = await db.query<{ id: number }>(`INSERT INTO chapters (subject_id, name, sort_order, search_text) VALUES ($1, 'শ্রোডিঞ্জার সমীকরণ', 1, 'শ্রোডিঞ্জার সমীকরণ') RETURNING id`, [s.rows[0]!.id]);
      return { yearId: 2, subjectId: s.rows[0]!.id, chapterId: c.rows[0]!.id };
    },
    async close() {
      await pool.end();
      await s3.stop();
      const a = createTestPool({ database: 'postgres' });
      const c = await a.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
      c.release();
      await a.end();
    },
  };
  return h;
}

/** A structurally valid PDF of exactly `size` bytes (header, filler, trailer). `seed` makes the content unique. */
export function makePdf(seed: string, size = 3000): Buffer {
  const head = `%PDF-1.4\n% ${seed}\n`;
  const tail = `\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`;
  const fill = Math.max(0, size - head.length - tail.length);
  return Buffer.from(head + 'x'.repeat(fill) + tail, 'latin1');
}

export const CAPTCHA = 'good-token';

export const noteMeta = (ids: { yearId: number; subjectId: number; chapterId: number }, title = 'শ্রোডিঞ্জার সমীকরণের ব্যাখ্যা') => ({
  noteTitle: title, questionTitle: `${title} — প্রশ্ন ১`, academicYearId: ids.yearId, subjectId: ids.subjectId, chapterId: ids.chapterId,
  topic: 'টাইম-ইনডিপেন্ডেন্ট সমীকরণ', sourceType: 'textbook', sourceDetails: 'Griffiths, Introduction to Quantum Mechanics', referenceDetails: 'অধ্যায় ২, পৃষ্ঠা ২৪–৩০', paperCode: 'PHY-301', originalAuthor: null, collegeName: 'ঢাকা কলেজ',
});

import { createHash } from 'node:crypto';
export const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** The whole admin upload flow as the browser performs it: stage -> PUT to storage -> complete. */
export async function uploadPdf(admin: Client, ids: Parameters<typeof noteMeta>[0], pdf: Buffer, title?: string) {
  const r = await admin.post('/api/admin/uploads', { ...noteMeta(ids, title), fileName: 'note.pdf', fileSize: pdf.length, sha256: sha(pdf) });
  if (r.status !== 201) return { stage: r };
  const put = await fetch(r.json.upload.url, { method: 'PUT', headers: r.json.upload.headers, body: new Uint8Array(pdf) });
  const done = await admin.post(`/api/admin/uploads/${r.json.id}/complete`);
  return { stage: r, put, done, id: r.json.id as string };
}
