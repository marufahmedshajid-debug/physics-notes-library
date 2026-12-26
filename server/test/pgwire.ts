/**
 * TEST-ONLY PostgreSQL client speaking the real wire protocol (v3) to a real PostgreSQL server.
 *
 * Why it exists: the `pg` / `@neondatabase/serverless` packages cannot be installed where this project was
 * written. This client mimics node-postgres' interface (`pool.connect()`, `client.query()`, `release()`) and
 * its default type parsing (int8 and numeric -> string, timestamptz -> Date, json -> object, bool -> boolean),
 * so the SQL in this project is executed by a genuine PostgreSQL 16 server. It is NOT used in production.
 */
import net from 'node:net';
import type { PoolClientLike, PoolLike } from '../src/db.js';

const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const i16 = (n: number) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const cstr = (s: string) => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]);
const msg = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type), i32(body.length + 4), body]);
};

function parseTimestamp(s: string): Date {
  return new Date(s.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
}
function parseValue(oid: number, text: string): unknown {
  switch (oid) {
    case 16: return text === 't';
    case 21: case 23: case 26: return Number(text);
    case 700: case 701: return Number(text);
    case 114: case 3802: return JSON.parse(text);
    case 1184: case 1114: return parseTimestamp(text);
    default: return text; // text, varchar, int8 (20), numeric (1700), uuid ... stay strings, as in node-postgres
  }
}
function serialize(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export class PgError extends Error {
  code?: string;
  constraint?: string;
  severity?: string;
}

class Conn {
  private buf = Buffer.alloc(0);
  private waiter: ((m: { type: string; body: Buffer }) => void) | null = null;
  private queue: { type: string; body: Buffer }[] = [];
  private fatal: Error | null = null;
  closed = false;

  private constructor(private sock: net.Socket) {
    sock.on('data', (d: Buffer) => { this.buf = Buffer.concat([this.buf, d]); this.pump(); });
    const die = (e: Error) => { this.fatal = e; this.closed = true; this.waiter?.({ type: '!', body: Buffer.from(e.message) }); this.waiter = null; };
    sock.on('error', die);
    sock.on('close', () => die(Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' })));
  }

  static async open(port: number, database: string): Promise<Conn> {
    const sock = await new Promise<net.Socket>((resolve, reject) => {
      const s = net.connect({ host: '127.0.0.1', port }, () => resolve(s));
      s.once('error', (e) => reject(Object.assign(e, { code: (e as NodeJS.ErrnoException).code })));
    });
    const c = new Conn(sock);
    const startup = Buffer.concat([i32(196608), cstr('user'), cstr('postgres'), cstr('database'), cstr(database), Buffer.from([0])]);
    sock.write(Buffer.concat([i32(startup.length + 4), startup]));
    for (;;) {
      const m = await c.next();
      if (m.type === 'R' && m.body.readInt32BE(0) !== 0) throw new Error('test client only supports trust authentication');
      if (m.type === 'E') throw c.error(m.body);
      if (m.type === 'Z') return c;
    }
  }

  private pump() {
    for (;;) {
      if (this.buf.length < 5) return;
      const len = this.buf.readInt32BE(1);
      if (this.buf.length < 1 + len) return;
      const m = { type: String.fromCharCode(this.buf[0]!), body: this.buf.subarray(5, 1 + len) };
      this.buf = this.buf.subarray(1 + len);
      if (this.waiter) { const w = this.waiter; this.waiter = null; w(m); } else this.queue.push(m);
    }
  }

  async next(): Promise<{ type: string; body: Buffer }> {
    if (this.queue.length) return this.queue.shift()!;
    if (this.fatal) throw Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
    const m = await new Promise<{ type: string; body: Buffer }>((resolve) => { this.waiter = resolve; });
    if (m.type === '!') throw Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
    return m;
  }

  error(body: Buffer): PgError {
    const f: Record<string, string> = {};
    let i = 0;
    while (body[i] !== 0 && i < body.length) {
      const k = String.fromCharCode(body[i]!);
      const end = body.indexOf(0, i + 1);
      f[k] = body.subarray(i + 1, end).toString('utf8');
      i = end + 1;
    }
    const e = new PgError(f.M ?? 'database error');
    e.code = f.C; e.constraint = f.n; e.severity = f.S;
    return e;
  }

  send(b: Buffer) { this.sock.write(b); }
  destroy() { this.closed = true; this.sock.destroy(); }

  async query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }> {
    if (values === undefined) this.send(msg('Q', cstr(text)));
    else {
      const params = values.map(serialize);
      this.send(Buffer.concat([
        msg('P', cstr(''), cstr(text), i16(0)),
        msg('B', cstr(''), cstr(''), i16(0), i16(params.length),
          ...params.map((p) => (p === null ? i32(-1) : Buffer.concat([i32(Buffer.byteLength(p)), Buffer.from(p, 'utf8')]))), i16(0)),
        msg('D', Buffer.from('P'), cstr('')),
        msg('E', cstr(''), i32(0)),
        msg('S'),
      ]));
    }
    let fields: { name: string; oid: number }[] = [];
    const rows: any[] = [];
    let rowCount: number | null = null;
    let error: PgError | null = null;
    for (;;) {
      const m = await this.next();
      if (m.type === 'T') {
        fields = [];
        let o = 2;
        for (let n = m.body.readInt16BE(0); n > 0; n--) {
          const end = m.body.indexOf(0, o);
          const name = m.body.subarray(o, end).toString('utf8');
          o = end + 1;
          fields.push({ name, oid: m.body.readInt32BE(o + 6) });
          o += 18;
        }
      } else if (m.type === 'D') {
        const row: Record<string, unknown> = {};
        let o = 2;
        for (const f of fields) {
          const len = m.body.readInt32BE(o);
          o += 4;
          if (len === -1) row[f.name] = null;
          else { row[f.name] = parseValue(f.oid, m.body.subarray(o, o + len).toString('utf8')); o += len; }
        }
        rows.push(row);
      } else if (m.type === 'C') {
        const tag = m.body.subarray(0, m.body.length - 1).toString();
        const n = Number(tag.split(' ').at(-1));
        rowCount = Number.isFinite(n) ? n : rowCount;
      } else if (m.type === 'E') error = this.error(m.body);
      else if (m.type === 'Z') {
        if (error) throw error;
        return { rows, rowCount };
      }
    }
  }
}

export interface TestPool extends PoolLike {
  /** The next n connect() calls fail like a suspended Neon compute that is still starting. */
  failNextConnects(n: number, code?: string): void;
  /** Drops every pooled connection, like a compute suspension closing idle sockets. */
  dropIdle(): void;
  connectCalls: number;
  end(): Promise<void>;
}

export function createTestPool(opts: { port?: number; database: string; max?: number }): TestPool {
  const port = opts.port ?? Number(process.env.TEST_PG_PORT ?? 54329);
  const free: Conn[] = [];
  const all = new Set<Conn>();
  let failures = 0;
  let failCode = 'ECONNREFUSED';
  const pool: TestPool = {
    connectCalls: 0,
    failNextConnects(n, code = 'ECONNREFUSED') { failures = n; failCode = code; },
    dropIdle() { for (const c of free.splice(0)) { all.delete(c); c.destroy(); } },
    async connect(): Promise<PoolClientLike> {
      pool.connectCalls++;
      if (failures > 0) {
        failures--;
        throw Object.assign(new Error(failCode === 'ETIMEDOUT' ? 'timeout exceeded when trying to connect' : `connect ${failCode} 127.0.0.1:${port}`), { code: failCode });
      }
      let conn = free.pop();
      while (conn?.closed) conn = free.pop();
      if (!conn) { conn = await Conn.open(port, opts.database); all.add(conn); }
      const c = conn;
      return {
        query: (text, values) => c.query(text, values),
        release(err) {
          if (err || c.closed) { all.delete(c); c.destroy(); } else free.push(c);
        },
      };
    },
    async end() { for (const c of all) c.destroy(); all.clear(); free.length = 0; },
  };
  return pool;
}
