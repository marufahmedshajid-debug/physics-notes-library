/**
 * Minimal forward-only SQL migration runner.
 *
 *  - Applies server/migrations/*.sql in name order, each inside one transaction.
 *  - Records name + SHA-256 in schema_migrations. If an already-applied file has been edited, it stops
 *    instead of guessing (so history is never silently rewritten).
 *  - Ordinary migrations only add things. The one that deletes the student account tables
 *    (0004_drop_student_accounts.sql) guards itself in SQL: it refuses to run on a database that still holds
 *    student accounts unless `confirmDropStudentData` is set (`npm run migrate -- --confirm-drop-student-data`).
 *  - Use the UNPOOLED connection string (advisory locks do not work through the transaction-mode pooler).
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PoolLike } from './db.js';

export interface MigrateOptions {
  /** Tells 0004_drop_student_accounts.sql that the owner has a backup and accepts losing student account data. */
  confirmDropStudentData?: boolean;
}

export async function migrate(pool: PoolLike, dir: string, log: (msg: string) => void = console.log, options: MigrateOptions = {}): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock(727274)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Map((await client.query('SELECT name, checksum FROM schema_migrations')).rows.map((r: any) => [r.name as string, r.checksum as string]));
    for (const file of files) {
      const sql = await readFile(join(dir, file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const before = done.get(file);
      if (before) {
        if (before !== checksum) throw new Error(`Migration ${file} was already applied but its contents have changed. Add a new migration instead of editing an applied one.`);
        log(`skip   ${file} (already applied)`);
        continue;
      }
      try {
        await client.query('BEGIN');
        if (options.confirmDropStudentData) await client.query("SET LOCAL app.confirm_drop_student_data = 'yes'");
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`Migration ${file} failed and was rolled back: ${(err as Error).message}`);
      }
      log(`apply  ${file}`);
      applied.push(file);
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock(727274)').catch(() => {});
    client.release();
  }
}
