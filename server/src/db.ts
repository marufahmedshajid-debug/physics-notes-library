/**
 * Database access for Neon PostgreSQL.
 *
 * Neon Free suspends an idle compute after about five minutes and starts it again when the next connection
 * arrives (the first connection after a long idle period can take a moment). Nothing here pings the
 * database on a timer. Instead, when a REAL request arrives and the last successful use was a while ago,
 * we run one cheap `SELECT 1` first, and retry connection-class failures a few times with short back-off.
 * If the database still cannot be reached, the visitor gets a 503 with Retry-After and a friendly message.
 *
 * Only connection acquisition and read-only statements are retried. A write is never re-sent after it
 * may have reached the server.
 */
import { HttpError } from './lib/errors.js';

export interface PoolClientLike {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  release(err?: Error | boolean): void;
}
export interface PoolLike {
  connect(): Promise<PoolClientLike>;
  end?(): Promise<void>;
}

export type Row = Record<string, any>;
export interface QueryResult<T> {
  rows: T[];
  count: number;
}
export interface Queryable {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
}

export interface DbOptions {
  /** Connection attempts per request (the first is not a retry). */
  attempts: number;
  /** Pause before attempt 2, 3, ... in milliseconds. */
  delaysMs: number[];
  /** Run the wake-up check when the database has not been used successfully for this long. */
  idleMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const DEFAULTS: DbOptions = {
  attempts: 3,
  delaysMs: [400, 1200],
  idleMs: 4 * 60_000,
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

const TRANSIENT_CODES = new Set([
  'ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNABORTED',
  '57P01', '57P02', '57P03', // admin shutdown / crash shutdown / cannot connect now
  '53300', // too many connections
]);

/** True for failures that mean "could not reach a running database right now". */
export function isTransientConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; cause?: unknown };
  if (typeof e.code === 'string' && (TRANSIENT_CODES.has(e.code) || e.code.startsWith('08'))) return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  if (/timeout exceeded when trying to connect|connection terminated|terminating connection|starting up|ended unexpectedly|connection (closed|refused|reset)|connect ETIMEDOUT|websocket/i.test(msg)) return true;
  return e.cause ? isTransientConnectionError(e.cause) : false;
}

export class DbUnavailableError extends HttpError {
  constructor(public override cause?: unknown) {
    super(503, 'db_unavailable', 'ডাটাবেস এখন চালু হচ্ছে। কয়েক সেকেন্ড পরে আবার চেষ্টা করুন।', undefined, { 'retry-after': '5' });
  }
}

/** Dates (timestamptz) become unix seconds, so the JSON API keeps the contract the frontend already uses. */
function normalizeRows<T>(rows: any[]): T[] {
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      const v = row[k];
      if (v instanceof Date) row[k] = Math.floor(v.getTime() / 1000);
    }
  }
  return rows as T[];
}

const READ_ONLY = /^\s*(select|with)\b(?![\s\S]*\b(insert|update|delete|for\s+update)\b)/i;

export function createDb(pool: PoolLike, options: Partial<DbOptions> = {}): Db {
  const o: DbOptions = { ...DEFAULTS, ...options };
  let lastOk = 0;

  async function acquire(): Promise<PoolClientLike> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < o.attempts; attempt++) {
      let client: PoolClientLike | undefined;
      try {
        client = await pool.connect();
        // Long idle period: absorb the compute wake-up with one idempotent statement.
        if (o.now() - lastOk > o.idleMs) await client.query('SELECT 1');
        lastOk = o.now();
        return client;
      } catch (err) {
        lastErr = err;
        try {
          client?.release(err instanceof Error ? err : true); // discard a broken connection
        } catch {
          /* ignore */
        }
        if (!isTransientConnectionError(err)) throw err;
        if (attempt < o.attempts - 1) await o.sleep(o.delaysMs[attempt] ?? o.delaysMs.at(-1) ?? 1000);
      }
    }
    console.error('Database unreachable after retries:', (lastErr as Error)?.message);
    throw new DbUnavailableError(lastErr);
  }

  async function run<T extends Row>(client: PoolClientLike, text: string, params?: unknown[]): Promise<QueryResult<T>> {
    const res = await client.query(text, params as unknown[] | undefined);
    lastOk = o.now();
    return { rows: normalizeRows<T>(res.rows ?? []), count: res.rowCount ?? 0 };
  }

  const db: Db = {
    async query<T extends Row>(text: string, params?: unknown[]) {
      const readOnly = READ_ONLY.test(text);
      for (let attempt = 0; ; attempt++) {
        const client = await acquire();
        try {
          const out = await run<T>(client, text, params);
          client.release();
          return out;
        } catch (err) {
          client.release(err instanceof Error ? err : true);
          if (readOnly && attempt === 0 && isTransientConnectionError(err)) continue;
          if (isTransientConnectionError(err)) throw new DbUnavailableError(err);
          throw err;
        }
      }
    },
    async tx<T>(fn: (q: Queryable) => Promise<T>) {
      const client = await acquire();
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await fn({ query: (text, params) => run(client, text, params) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          broken = true;
        }
        if (isTransientConnectionError(err)) throw new DbUnavailableError(err);
        throw err;
      } finally {
        client.release(broken ? true : undefined);
      }
    },
  };
  return db;
}

/** First row or null. */
export async function first<T extends Row = Row>(q: Queryable, text: string, params?: unknown[]): Promise<T | null> {
  return (await q.query<T>(text, params)).rows[0] ?? null;
}

export const isUniqueViolation = (err: unknown, constraint?: string) =>
  (err as { code?: string })?.code === '23505' && (!constraint || String((err as { constraint?: string }).constraint ?? '').includes(constraint));
export const isForeignKeyViolation = (err: unknown) => (err as { code?: string })?.code === '23503';
