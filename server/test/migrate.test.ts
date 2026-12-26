/**
 * The migration runner: re-runnable, never rewrites history, never leaves a half-applied file behind.
 * It also proves the upgrade from the previous version (student accounts, Better Auth tables) keeps every PDF record,
 * note, report, request, vote and audit entry. Runs against the throwaway local PostgreSQL, not Neon.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { migrate } from '../src/migrate.js';
import { MIGRATIONS } from './harness.js';
import { createTestPool, type TestPool } from './pgwire.js';

const made: string[] = [];
const dirs: string[] = [];

async function newDb(): Promise<{ name: string; pool: TestPool }> {
  const name = `pn_mig_${randomBytes(5).toString('hex')}`;
  const admin = createTestPool({ database: 'postgres' });
  const c = await admin.connect();
  await c.query(`CREATE DATABASE ${name}`);
  c.release();
  await admin.end();
  made.push(name);
  return { name, pool: createTestPool({ database: name }) };
}
async function migrationsDir(only?: (f: string) => boolean): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'pn-migrations-'));
  dirs.push(dir);
  for (const f of await readdir(MIGRATIONS)) if (!only || only(f)) await cp(join(MIGRATIONS, f), join(dir, f));
  return dir;
}
const q = async (pool: TestPool, sql: string, params: unknown[] = []) => {
  const c = await pool.connect();
  try { return (await c.query(sql, params)).rows as any[]; } finally { c.release(); }
};
const n = async (pool: TestPool, sql: string) => Number((await q(pool, sql))[0]!.n);

after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  const admin = createTestPool({ database: 'postgres' });
  const c = await admin.connect();
  for (const name of made) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
  c.release();
  await admin.end();
});

describe('the shipped migration files', () => {
  test('files only add things or relax constraints; the one file that deletes student data says so and is guarded', async () => {
    const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort();
    assert.deepEqual(files, ['0001_auth.sql', '0002_domain.sql', '0003_public_reader.sql', '0004_drop_student_accounts.sql']);
    for (const f of files) {
      const sql = (await readFile(join(MIGRATIONS, f), 'utf8')).replace(/--.*$/gm, '');
      if (/drop/i.test(f)) {
        assert.match(sql, /app\.confirm_drop_student_data/, `${f} must refuse to run on a database with students unless confirmed`);
        assert.match(sql, /RAISE EXCEPTION/);
        assert.doesNotMatch(sql, /\b(truncate|delete\s+from|drop\s+schema|drop\s+database)\b/i, `${f}: only the student tables and columns may go`);
        const dropped = [...sql.matchAll(/drop\s+table\s+(?:if\s+exists\s+)?("?\w+"?)/gi)].map((m) => m[1]!.replace(/"/g, ''));
        assert.deepEqual(dropped.sort(), ['account', 'password_reset_links', 'rateLimit', 'session', 'user', 'verification'].sort());
        const cols = [...sql.matchAll(/alter\s+table\s+(\w+)\s+drop\s+column\s+(\w+)/gi)].map((m) => `${m[1]}.${m[2]}`);
        assert.deepEqual(cols.sort(), ['mistake_reports.user_id', 'note_request_votes.user_id', 'note_requests.user_id', 'notes.download_count', 'notes.uploaded_by_user_id']);
        continue;
      }
      assert.doesNotMatch(sql, /\b(drop\s+(table|column|schema|database)|truncate|delete\s+from)\b/i, `${f} must only add things`);
      const added = new Set([...sql.matchAll(/add\s+column\s+(\w+)/gi)].map((m) => m[1]!.toLowerCase()));
      for (const m of sql.matchAll(/\bupdate\s+(\w+)\s+set\s+(\w+)/gi)) {
        assert.ok(added.has(m[2]!.toLowerCase()), `${f}: UPDATE ${m[1]} SET ${m[2]} may only fill a column added in the same file`);
      }
    }
  });

  test('a fresh install reaches the final schema with no confirmation, and the migration runner is repeatable', async () => {
    const { pool } = await newDb();
    const dir = await migrationsDir();
    const applied = await migrate(pool, dir, () => {});
    assert.deepEqual(applied, ['0001_auth.sql', '0002_domain.sql', '0003_public_reader.sql', '0004_drop_student_accounts.sql']);
    assert.equal(await n(pool, 'SELECT count(*) AS n FROM academic_years'), 4);
    assert.equal(await n(pool, `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('user','session','account','verification','rateLimit','password_reset_links')`), 0);
    await q(pool, `INSERT INTO subjects (academic_year_id, name, sort_order, search_text) VALUES (1, 'পদার্থবিজ্ঞান', 1, 'পদার্থবিজ্ঞান')`);
    assert.deepEqual(await migrate(pool, dir, () => {}), []);
    assert.equal(await n(pool, 'SELECT count(*) AS n FROM subjects'), 1);
    await pool.end();
  });

  test('an applied file that was edited afterwards is refused instead of being re-run', async () => {
    const { pool } = await newDb();
    const dir = await migrationsDir();
    await migrate(pool, dir, () => {});
    const f = join(dir, '0002_domain.sql');
    const original = await readFile(f, 'utf8');
    await writeFile(f, original + '\n-- edited later\n');
    await assert.rejects(migrate(pool, dir, () => {}), /already applied but its contents have changed/);
    await writeFile(f, original);
    assert.deepEqual(await migrate(pool, dir, () => {}), []);
    await pool.end();
  });

  test('a new migration that fails is rolled back completely and does not block a corrected one', async () => {
    const { pool } = await newDb();
    const dir = await migrationsDir();
    await migrate(pool, dir, () => {});
    await q(pool, `INSERT INTO subjects (academic_year_id, name, sort_order, search_text) VALUES (1, 'পদার্থবিজ্ঞান', 1, 'পদার্থবিজ্ঞান')`);
    const bad = join(dir, '0005_broken.sql');
    await writeFile(bad, 'CREATE TABLE half_done (id int);\nINSERT INTO no_such_table VALUES (1);\n');
    await assert.rejects(migrate(pool, dir, () => {}), /0005_broken\.sql failed and was rolled back/);
    assert.equal(await n(pool, `SELECT count(*) AS n FROM information_schema.tables WHERE table_name = 'half_done'`), 0);
    assert.equal(await n(pool, `SELECT count(*) AS n FROM schema_migrations WHERE name = '0005_broken.sql'`), 0);
    assert.equal(await n(pool, 'SELECT count(*) AS n FROM subjects'), 1, 'existing rows are untouched');
    await writeFile(bad, 'CREATE TABLE fixed_later (id int);\n');
    assert.deepEqual(await migrate(pool, dir, () => {}), ['0005_broken.sql']);
    await pool.end();
  });
});

describe('upgrading the previous version (student accounts, Better Auth tables, download counters)', () => {
  let pool: TestPool;
  let dir: string;
  const counts: Record<string, number> = {};

  before(async () => {
    ({ pool } = await newDb());
    dir = await migrationsDir((f) => /^000[12]_/.test(f)); // the database as the previous release left it
    assert.deepEqual(await migrate(pool, dir, () => {}), ['0001_auth.sql', '0002_domain.sql']);
    const users = [['u-admin', 'রফিক অ্যাডমিন', 'Admin@Example.com', 'admin', false], ['u-s1', 'ছাত্র এক', 's1@example.com', 'user', false], ['u-s2', 'ছাত্র দুই', 's2@example.com', 'user', false], ['u-banned-admin', 'বন্ধ অ্যাডমিন', 'old-admin@example.com', 'admin', true]];
    for (const [id, name, email, role, banned] of users) {
      await q(pool, `INSERT INTO "user" (id, name, email, role, banned, "collegeName", "academicYear") VALUES ($1, $2, $3, $4, $5, 'ঢাকা কলেজ', 2)`, [id, name, email, role, banned]);
    }
    await q(pool, `INSERT INTO "account" (id, "accountId", "providerId", "userId", password) VALUES ('a1', 'u-admin', 'credential', 'u-admin', 'better-auth-hash')`);
    await q(pool, `INSERT INTO "session" (id, "expiresAt", token, "userId") VALUES ('s1', now() + interval '1 day', 'tok', 'u-s1')`);
    const s = (await q(pool, `INSERT INTO subjects (academic_year_id, name, sort_order, search_text) VALUES (2, 'কোয়ান্টাম মেকানিক্স', 1, 'কোয়ান্টাম') RETURNING id`))[0]!.id;
    const c = (await q(pool, `INSERT INTO chapters (subject_id, name, sort_order, search_text) VALUES ($1, 'শ্রোডিঞ্জার', 1, 'শ্রোডিঞ্জার') RETURNING id`, [s]))[0]!.id;
    for (const [id, status, by] of [['n1', 'published', 'u-admin'], ['n2', 'pending', 'u-admin'], ['n3', 'rejected', 'u-s1'], ['n4', 'removed', 'u-banned-admin']] as const) {
      await q(pool,
        `INSERT INTO notes (id, note_title, question_title, academic_year_id, subject_id, chapter_id, topic, source_type, source_details, reference_details, original_author,
                            uploaded_by_user_id, college_name, storage_key, file_size, checksum, status, search_own, search_full, view_count, download_count)
         VALUES ($1, 'শিরোনাম ' || $1, 'প্রশ্ন ' || $1, 2, $2, $3, 'বিষয়', 'textbook', 'Griffiths', 'পৃষ্ঠা ২৪', 'মূল লেখক', $4, 'রাজশাহী কলেজ', 'notes/' || $1 || '/f.pdf', 1234, repeat('a', 64), $5, 'x', 'x', 7, 5)`,
        [id, s, c, by, status]);
    }
    await q(pool, `INSERT INTO mistake_reports (id, note_id, user_id, description) VALUES ('r1', 'n1', 'u-s1', 'দ্বিতীয় পৃষ্ঠায় ভুল আছে'), ('r2', 'n1', 'u-s2', 'আরেকটি ভুল')`);
    await q(pool, `INSERT INTO note_requests (id, user_id, type, academic_year_id, subject, chapter, topic, description, vote_count) VALUES ('q1', 'u-s1', 'note', 2, 'ক', 'খ', 'অসীম কূপ', 'নোট চাই', 2), ('q2', 'u-s2', 'suggestion', NULL, NULL, NULL, 'ডার্ক মোড', 'চাই', 0)`);
    await q(pool, `INSERT INTO note_request_votes (request_id, user_id) VALUES ('q1', 'u-s1'), ('q1', 'u-s2')`);
    await q(pool, `INSERT INTO audit_logs (actor_id, action, target_type, target_id) VALUES ('u-admin', 'note.publish', 'note', 'n1'), ('u-s1', 'x', 'y', 'z')`);
    for (const t of ['notes', 'mistake_reports', 'note_requests', 'note_request_votes', 'audit_logs', 'academic_years', 'subjects', 'chapters']) counts[t] = await n(pool, `SELECT count(*) AS n FROM ${t}`);
    for (const f of await readdir(MIGRATIONS)) if (/^000[34]_/.test(f)) await cp(join(MIGRATIONS, f), join(dir, f));
  });
  after(async () => { await pool.end(); });

  test('without the confirmation the destructive step refuses, rolls back, and nothing is lost', async () => {
    await assert.rejects(migrate(pool, dir, () => {}), /0004_drop_student_accounts\.sql failed and was rolled back[\s\S]*still holds student accounts/);
    // 0003 (add-only) was applied and kept; 0004 changed nothing.
    assert.equal(await n(pool, `SELECT count(*) AS n FROM schema_migrations WHERE name = '0003_public_reader.sql'`), 1);
    assert.equal(await n(pool, `SELECT count(*) AS n FROM schema_migrations WHERE name = '0004_drop_student_accounts.sql'`), 0);
    assert.equal(await n(pool, `SELECT count(*) AS n FROM "user"`), 4, 'student accounts are still there');
    assert.equal(await n(pool, `SELECT count(*) AS n FROM "account"`), 1);
    for (const [t, c] of Object.entries(counts)) assert.equal(await n(pool, `SELECT count(*) AS n FROM ${t}`), c, t);
  });

  test('after 0003 alone: administrators are copied without a password, uploaders and votes are converted, nothing is deleted', async () => {
    const admins = await q(pool, 'SELECT id, email, name, password_hash, disabled FROM admins ORDER BY id');
    assert.deepEqual(admins.map((a) => [a.id, a.email, a.name, a.password_hash, a.disabled]), [
      ['u-admin', 'admin@example.com', 'রফিক অ্যাডমিন', null, false],
      ['u-banned-admin', 'old-admin@example.com', 'বন্ধ অ্যাডমিন', null, true],
    ]);
    const notes = await q(pool, 'SELECT id, uploaded_by_name, uploaded_by_admin_id FROM notes ORDER BY id');
    assert.deepEqual(notes.map((r) => [r.id, r.uploaded_by_name, r.uploaded_by_admin_id]), [
      ['n1', 'রফিক অ্যাডমিন', 'u-admin'], ['n2', 'রফিক অ্যাডমিন', 'u-admin'], ['n3', 'ছাত্র এক', null], ['n4', 'বন্ধ অ্যাডমিন', 'u-banned-admin'],
    ]);
    const votes = await q(pool, 'SELECT voter_hash FROM note_request_votes');
    assert.equal(votes.length, 2);
    assert.equal(new Set(votes.map((v) => v.voter_hash)).size, 2, 'two old voters stay two distinct voters');
    assert.ok(votes.every((v) => /^[0-9a-f]{64}$/.test(v.voter_hash)));
  });

  test('with the confirmation the student tables go, and every PDF record, note, report, request, vote and audit entry stays', async () => {
    const run = await migrate(pool, dir, () => {}, { confirmDropStudentData: true });
    assert.deepEqual(run, ['0004_drop_student_accounts.sql']);
    assert.equal(await n(pool, `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('user','session','account','verification','rateLimit','password_reset_links')`), 0);
    assert.equal(await n(pool, `SELECT count(*) AS n FROM information_schema.columns WHERE column_name IN ('user_id','uploaded_by_user_id','download_count') AND table_schema = 'public'`), 0);
    for (const [t, c] of Object.entries(counts)) assert.equal(await n(pool, `SELECT count(*) AS n FROM ${t}`), c, `${t} keeps all its rows`);
    const note = (await q(pool, `SELECT status, storage_key, file_size, checksum, original_author, college_name, source_details, reference_details, topic, view_count, uploaded_by_name FROM notes WHERE id = 'n1'`))[0]!;
    assert.deepEqual(note, { status: 'published', storage_key: 'notes/n1/f.pdf', file_size: 1234, checksum: 'a'.repeat(64), original_author: 'মূল লেখক', college_name: 'রাজশাহী কলেজ', source_details: 'Griffiths', reference_details: 'পৃষ্ঠা ২৪', topic: 'বিষয়', view_count: 7, uploaded_by_name: 'রফিক অ্যাডমিন' });
    assert.deepEqual((await q(pool, 'SELECT id, status FROM notes ORDER BY id')).map((r) => r.status), ['published', 'pending', 'rejected', 'removed']);
    assert.equal((await q(pool, `SELECT vote_count FROM note_requests WHERE id = 'q1'`))[0]!.vote_count, 2);
    assert.equal((await q(pool, `SELECT description FROM mistake_reports WHERE id = 'r1'`))[0]!.description, 'দ্বিতীয় পৃষ্ঠায় ভুল আছে');
    assert.equal(await n(pool, 'SELECT count(*) AS n FROM admins'), 2);
    assert.equal((await q(pool, `SELECT actor_id FROM audit_logs ORDER BY id`))[0]!.actor_id, 'u-admin');
    // The converted database accepts the new anonymous data.
    await q(pool, `INSERT INTO note_request_votes (request_id, voter_hash) VALUES ('q1', repeat('b', 40))`);
    await q(pool, `INSERT INTO mistake_reports (id, note_id, description) VALUES ('r3', 'n1', NULL)`);
    await assert.rejects(q(pool, `INSERT INTO note_request_votes (request_id, voter_hash) VALUES ('q1', repeat('b', 40))`), (e: any) => e.code === '23505');
    assert.deepEqual(await migrate(pool, dir, () => {}, { confirmDropStudentData: true }), [], 'nothing left to apply');
  });

  test('a previous-version database with only administrators needs no confirmation', async () => {
    const { pool: p2 } = await newDb();
    const d2 = await migrationsDir((f) => /^000[12]_/.test(f));
    await migrate(p2, d2, () => {});
    await q(p2, `INSERT INTO "user" (id, name, email, role, "collegeName", "academicYear") VALUES ('only-admin', 'একমাত্র', 'only@example.com', 'admin', 'ঢাকা কলেজ', 1)`);
    for (const f of await readdir(MIGRATIONS)) if (/^000[34]_/.test(f)) await cp(join(MIGRATIONS, f), join(d2, f));
    assert.deepEqual(await migrate(p2, d2, () => {}), ['0003_public_reader.sql', '0004_drop_student_accounts.sql']);
    assert.equal((await q(p2, 'SELECT email FROM admins'))[0]!.email, 'only@example.com');
    await p2.end();
  });
});
