/**
 * Database wake-up and failure handling.
 *
 * What this proves: the retry / wake-up logic in server/src/db.ts behaves correctly against a REAL PostgreSQL
 * server whose connections are refused, dropped or terminated.
 * What it does NOT prove: that a real Neon compute suspends and resumes. Neon itself could not be reached from
 * where this was written, so "suspension" is simulated (connections refused, sockets destroyed, the whole
 * PostgreSQL server stopped and started again). Test it for real with docs/NEON-SETUP.md ("Idle test").
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { createDb, DbUnavailableError, isTransientConnectionError, type PoolLike } from '../src/db.js';
import { setup, type Harness } from './harness.js';
import { createTestPool } from './pgwire.js';

/**
 * The stop/start test needs to stop the local PostgreSQL server, which would disturb other test files running
 * at the same time, so it only runs when you give it the two commands (and `npm test` runs files one at a time).
 *   TEST_PG_STOP_CMD="pg_ctl -D /path/to/data -m fast stop"   TEST_PG_START_CMD="pg_ctl -D /path/to/data start"
 */
const STOP = process.env.TEST_PG_STOP_CMD;
const START = process.env.TEST_PG_START_CMD;
const sh = (cmd: string) => execFileSync('sh', ['-c', cmd], { stdio: 'ignore' });
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('error classification', () => {
  const transient: unknown[] = [
    Object.assign(new Error('x'), { code: 'ECONNRESET' }),
    Object.assign(new Error('x'), { code: 'ETIMEDOUT' }),
    Object.assign(new Error('x'), { code: 'ECONNREFUSED' }),
    Object.assign(new Error('x'), { code: 'EAI_AGAIN' }),
    Object.assign(new Error('x'), { code: '57P01' }),
    Object.assign(new Error('x'), { code: '57P03' }),
    Object.assign(new Error('x'), { code: '53300' }),
    Object.assign(new Error('x'), { code: '08006' }),
    new Error('timeout exceeded when trying to connect'),
    new Error('Connection terminated unexpectedly'),
    new Error('the database system is starting up'),
    new Error('WebSocket connection failed'),
    Object.assign(new Error('wrapped'), { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) }),
  ];
  const permanent: unknown[] = [
    Object.assign(new Error('duplicate key'), { code: '23505' }),
    Object.assign(new Error('relation does not exist'), { code: '42P01' }),
    Object.assign(new Error('syntax error'), { code: '42601' }),
    Object.assign(new Error('permission denied'), { code: '42501' }),
    Object.assign(new Error('password authentication failed'), { code: '28P01' }),
    new Error('something else'),
    null, undefined, 'text', 42,
  ];
  test('connection-class failures are retried', () => {
    for (const e of transient) assert.equal(isTransientConnectionError(e), true, String((e as Error).message));
  });
  test('SQL, constraint and credential errors are never retried', () => {
    for (const e of permanent) assert.equal(isTransientConnectionError(e), false, String((e as Error)?.message ?? e));
  });
});

describe('connection wake-up (simulated Neon cold start)', () => {
  let h: Harness;
  const clk = { now: 1_800_000_000_000 };
  before(async () => {
    h = await setup({ dbOptions: { now: () => clk.now } }); // sleep is a no-op here; real sleeps are used further down
    await h.sql(`INSERT INTO subjects (academic_year_id, name, sort_order, search_text) VALUES (1, 'পদার্থ', 1, 'পদার্থ')`);
  });
  after(async () => { await h.close(); });

  test('a request that arrives while the database is still starting succeeds after retries', async () => {
    const c = h.client();
    await c.get('/api/years'); // warm
    const before = h.pool.connectCalls;
    h.pool.failNextConnects(2);
    const r = await c.get('/api/years');
    assert.equal(r.status, 200);
    assert.equal(r.json.items.length, 4);
    assert.equal(h.pool.connectCalls - before, 3, 'two refused connects, then one that works');
  });

  test('when the database stays down the visitor gets a clear 503 with Retry-After, and the next request recovers', async () => {
    const c = h.client();
    h.pool.failNextConnects(3, 'ETIMEDOUT');
    const down = await c.get('/api/years');
    assert.equal(down.status, 503);
    assert.equal(down.json.error.code, 'db_unavailable');
    assert.equal(down.headers.get('retry-after'), '5');
    assert.match(down.json.error.message, /ডাটাবেস/);
    assert.doesNotMatch(down.text, /ETIMEDOUT|127\.0\.0\.1|postgres/i, 'no internals leak to the visitor');
    const up = await c.get('/api/years');
    assert.equal(up.status, 200);
  });

  test('ten visitors arriving together while the database wakes all get an answer', async () => {
    const clients = Array.from({ length: 10 }, () => h.client());
    h.pool.dropIdle();
    h.pool.failNextConnects(2);
    const rs = await Promise.all(clients.map((c) => c.get('/api/years')));
    assert.deepEqual(rs.map((r) => r.status), Array(10).fill(200));
  });

  test('after a long quiet period one cheap SELECT 1 runs first, but only because a real request arrived', async () => {
    const log: string[] = [];
    const logged: PoolLike = {
      async connect() {
        const c = await h.pool.connect();
        return { query: (t, v) => { log.push(t.trim().slice(0, 40)); return c.query(t, v); }, release: (e) => c.release(e) };
      },
    };
    const db = createDb(logged, { now: () => clk.now, sleep: async () => {} });
    await db.query('SELECT 1 AS a');
    assert.deepEqual(log, ['SELECT 1', 'SELECT 1 AS a'], 'first use of a cold instance runs the wake-up check');
    log.length = 0;
    await db.query('SELECT 2 AS a');
    assert.deepEqual(log, ['SELECT 2 AS a'], 'a busy database is not pinged');
    log.length = 0;
    clk.now += 10 * 60_000; // ten quiet minutes: Neon would have suspended the compute
    h.pool.dropIdle();
    await db.query('SELECT 3 AS a');
    assert.deepEqual(log, ['SELECT 1', 'SELECT 3 AS a']);
  });

  test('connections killed on the server side while idle do not break the next request', async () => {
    const c = h.client();
    assert.equal((await c.get('/api/years')).status, 200);
    clk.now += 30 * 60_000;
    const dbName = (await h.sql<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    const killer = createTestPool({ database: 'postgres' });
    const k = await killer.connect();
    const killed = await k.query(`SELECT pg_terminate_backend(pid) AS ok FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [dbName]);
    k.release();
    await killer.end();
    assert.ok(killed.rows.length >= 1, 'at least one pooled connection was terminated');
    // No pause: the request may reach the pool before it has noticed the closed sockets.
    const r = await c.get('/api/years');
    assert.equal(r.status, 200);
    assert.equal((await c.get('/api/years')).status, 200);
  });

  test('nothing touches the database while nobody is visiting', async () => {
    const c = h.client();
    await c.get('/api/years');
    const calls = h.pool.connectCalls;
    await realSleep(1500);
    assert.equal(h.pool.connectCalls, calls, 'no background connections were opened');
  });
});

describe('retry rules for statements', () => {
  let h: Harness;
  /** Wraps the real pool: the statement REALLY executes on the server, then the connection "dies" before the answer arrives (the worst case). */
  const faults = { match: null as RegExp | null, left: 0, executed: [] as string[] };
  before(async () => {
    h = await setup();
    await h.sql(`CREATE TABLE probe (id serial PRIMARY KEY, v text)`);
  });
  after(async () => { await h.close(); });

  const flaky = (): PoolLike => ({
    async connect() {
      const c = await h.pool.connect();
      return {
        async query(text, values) {
          const res = await c.query(text, values);
          if (/^\s*(insert|select \* from probe)/i.test(text)) faults.executed.push(text.trim().split(/\s+/)[0]!.toLowerCase());
          if (faults.match?.test(text) && faults.left > 0) {
            faults.left--;
            throw Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
          }
          return res;
        },
        release: (e) => c.release(e),
      };
    },
  });

  test('a read-only statement is retried once and then succeeds', async () => {
    const db = createDb(flaky(), { sleep: async () => {} });
    faults.executed.length = 0;
    faults.match = /select \* from probe/i; faults.left = 1;
    const r = await db.query('SELECT * FROM probe');
    assert.equal(r.rows.length, 0);
    assert.deepEqual(faults.executed, ['select', 'select']);
  });

  test('a write is never sent twice, even when the answer was lost', async () => {
    const db = createDb(flaky(), { sleep: async () => {} });
    faults.executed.length = 0;
    faults.match = /insert into probe/i; faults.left = 5;
    await assert.rejects(db.query(`INSERT INTO probe (v) VALUES ($1)`, ['once']), (e: unknown) => e instanceof DbUnavailableError);
    faults.match = null;
    assert.deepEqual(faults.executed, ['insert'], 'the INSERT reached the server exactly once');
    const rows = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM probe`);
    assert.equal(rows.rows[0]!.n, 1);
  });

  test('a transaction that loses its connection is rolled back and not repeated', async () => {
    const db = createDb(flaky(), { sleep: async () => {} });
    faults.match = /insert into probe \(v\) values \('second'\)/i; faults.left = 5;
    await assert.rejects(
      db.tx(async (q) => {
        await q.query(`INSERT INTO probe (v) VALUES ('first')`);
        await q.query(`INSERT INTO probe (v) VALUES ('second')`);
      }),
      (e: unknown) => e instanceof DbUnavailableError,
    );
    faults.match = null;
    const n = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM probe WHERE v IN ('first','second')`);
    assert.equal(n.rows[0]!.n, 0, 'nothing from the failed transaction was kept');
  });

  test('permanent SQL errors are raised at once, without retries or a 503', async () => {
    let connects = 0;
    const counting: PoolLike = { async connect() { connects++; return h.pool.connect(); } };
    const db = createDb(counting, { sleep: async () => {} });
    await assert.rejects(db.query('SELECT * FROM no_such_table'), (e: any) => e.code === '42P01' && !(e instanceof DbUnavailableError));
    assert.equal(connects, 1);
  });
});

describe('the whole database server going away and coming back (real sleeps)', { skip: !STOP || !START ? 'set TEST_PG_STOP_CMD and TEST_PG_START_CMD to run this test' : false }, () => {
  let h: Harness;
  before(async () => {
    h = await setup({ dbOptions: { attempts: 6, delaysMs: [300, 600, 900, 1200, 1500], sleep: realSleep } });
  });
  after(async () => {
    try { sh(START!); } catch { /* already running */ }
    await h.close();
  });

  test('requests sent while PostgreSQL is stopped succeed once it starts again', async () => {
    const c = h.client();
    assert.equal((await c.get('/api/years')).status, 200);

    sh(STOP!); // all connections drop, new ones are refused
    const started = Date.now();
    const inFlight = c.get('/api/years'); // arrives while the "compute" is suspended
    const second = h.client().get('/api/years');
    await realSleep(900);
    const boot = spawn('sh', ['-c', START!], { stdio: 'ignore', detached: true }); // the "wake-up"
    boot.unref();
    const [a, b] = await Promise.all([inFlight, second]);
    assert.equal(a.status, 200, a.text);
    assert.equal(b.status, 200, b.text);
    assert.ok(Date.now() - started >= 800, 'the requests really did wait for the database');
    assert.ok(h.pool.connectCalls > 2);
  });
});

describe('policy checks on the source tree', () => {
  const root = new URL('../../', import.meta.url);
  const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

  test('no keep-alive: no timers that touch the database, no cron jobs', () => {
    const vercel = JSON.parse(read('vercel.json'));
    assert.equal(vercel.crons, undefined, 'vercel.json must not define crons');
    const sources = execFileSync('find', ['server/src', 'api', '-name', '*.ts'], { cwd: root.pathname, encoding: 'utf8' }).trim().split('\n');
    for (const f of sources) {
      const code = read(f);
      assert.doesNotMatch(code, /setInterval\s*\(/, `${f}: setInterval`);
      assert.doesNotMatch(code, /\bcron\b/i, `${f}: cron`);
    }
  });
});
