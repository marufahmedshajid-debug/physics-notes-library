import type { ZodTypeAny, z } from 'zod';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { Deps } from '../deps.js';
import { HttpError, notFound, unauthorized } from './errors.js';
import { loadAdmin, type Admin } from '../auth/admin.js';

export { HttpError, notFound };

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export interface Ctx {
  req: Request;
  deps: Deps;
  cfg: Config;
  db: Db;
  url: URL;
  params: Record<string, string>;
  /** Unix seconds. */
  now: number;
  /** Raw client IP as reported by the platform. Never stored; only a keyed hash is (see guard.ipKey). */
  ip: string;
  /** The signed-in administrator, read from the server-side session (cached per request). Visitors have no session. */
  getAdmin(): Promise<Admin | null>;
  requireAdmin(): Promise<Admin>;
}

export function clientIp(req: Request): string {
  // Vercel documents x-forwarded-for as the client's public IP and x-vercel-forwarded-for as identical to it.
  const raw = req.headers.get('x-vercel-forwarded-for') ?? req.headers.get('x-forwarded-for') ?? '';
  return raw.split(',')[0]?.trim() || 'local';
}

export function makeCtx(req: Request, deps: Deps, url: URL, params: Record<string, string>): Ctx {
  let admin: Promise<Admin | null> | undefined;
  const now = Math.floor(deps.clock() / 1000);
  const getAdmin = () => (admin ??= loadAdmin(deps, req.headers, now));
  return {
    req, deps, cfg: deps.cfg, db: deps.db, url, params, now, ip: clientIp(req), getAdmin,
    async requireAdmin() {
      const a = await getAdmin();
      if (!a) throw unauthorized();
      return a;
    },
  };
}

type Handler = (c: Ctx) => Promise<Response>;
/** 'public' needs nothing; 'admin' needs a signed-in administrator. There is no student level. */
export type Access = 'public' | 'admin';
interface Route {
  method: string;
  path: string;
  regex: RegExp;
  keys: string[];
  access: Access;
  handler: Handler;
}

export class Router {
  private routes: Route[] = [];

  add(method: string, path: string, access: Access, handler: Handler) {
    const keys: string[] = [];
    const source = path.replace(/:(\w+)/g, (_m, key: string) => {
      keys.push(key);
      return '([^/]+)';
    });
    this.routes.push({ method, path, regex: new RegExp(`^${source}$`), keys, access, handler });
  }

  /** Every registered route with its guard level. Used by the tests to prove that no route is left unguarded. */
  list(): { method: string; path: string; access: Access }[] {
    return this.routes.map(({ method, path, access }) => ({ method, path, access }));
  }

  match(method: string, pathname: string) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.regex.exec(pathname);
      if (!m) continue;
      const params: Record<string, string> = {};
      try {
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]!)));
      } catch {
        return null; // malformed percent-encoding
      }
      // PostgreSQL text cannot hold NUL, and control characters never belong in an id.
      if (Object.values(params).some((v) => /[\u0000-\u001f\u007f]/.test(v))) return null;
      return { route: r, params };
    }
    return null;
  }
}

/** PostgreSQL text cannot contain U+0000; refuse it up front instead of failing later with a database error. */
export function rejectNul(rawJson: string): void {
  if (/\\u0000/i.test(rawJson) || rawJson.includes('\u0000')) throw new HttpError(400, 'bad_json', 'অনুরোধটি সঠিক নয়।');
}

export async function readJson<S extends ZodTypeAny>(req: Request, schema: S): Promise<z.infer<S>> {
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'bad_content_type', 'অনুরোধটি সঠিক নয়।');
  }
  const text = await req.text();
  if (text.length > 64 * 1024) throw new HttpError(413, 'too_large', 'অনুরোধটি অনেক বড়।');
  rejectNul(text);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'bad_json', 'অনুরোধটি সঠিক নয়।');
  }
  return validate(raw, schema);
}

export function validate<S extends ZodTypeAny>(raw: unknown, schema: S): z.infer<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) fields[issue.path.join('.') || '_'] ??= issue.message;
    throw new HttpError(422, 'validation', 'ফর্মের তথ্য ঠিক করুন।', fields);
  }
  return result.data;
}

export function pageParam(url: URL): number {
  const n = Math.floor(Number(url.searchParams.get('page') ?? '1'));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 10_000) : 1;
}
export const PAGE_SIZE = 20;

/** Fetch PAGE_SIZE + 1 rows and pass them here; avoids a separate COUNT(*) scan. */
export function paged<T>(rows: T[], page: number) {
  return { items: rows.slice(0, PAGE_SIZE), page, hasMore: rows.length > PAGE_SIZE };
}
