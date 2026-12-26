/**
 * Usage (from the project root, with the variables from .env.example set in your shell or a .env file you load yourself):
 *   npm run backup:db                       full database dump with pg_dump (needs PostgreSQL client tools on your computer)
 *   npm run backup:metadata                 JSON export of the notes, the subject tree and the public reports/requests/votes
 *   npm run backup:files                    save every PDF and report screenshot to backups/files (skips files already saved)
 *   npm run restore:files -- backups/files  upload PDFs and screenshots that are missing from the bucket
 * Backups are written to ./backups (git-ignored). Nothing is ever copied into Tigris.
 */
import { Pool } from '@neondatabase/serverless';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { backupFiles, backupMetadata, restoreFiles } from '../src/backup.js';
import type { PoolLike } from '../src/db.js';
import { TigrisStorage } from '../src/storage/tigris.js';

const [mode, arg] = process.argv.slice(2);
const direct = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
const die = (m: string): never => { console.error(m); process.exit(1); };
if (!direct) die('Set DATABASE_URL_UNPOOLED (the direct Neon connection string).');

const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
if (mode === 'db') {
  mkdirSync('backups', { recursive: true });
  const file = `backups/db-${stamp}.dump`;
  try {
    execFileSync('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--file', file, direct!], { stdio: 'inherit' });
  } catch {
    die('pg_dump failed or is not installed. Install the PostgreSQL client tools (version 16 or newer) and try again.');
  }
  console.log(`Database dump written to ${file}`);
} else if (mode === 'metadata' || mode === 'files' || mode === 'restore-files') {
  const cfg = loadConfig({ ...process.env, DATABASE_URL: direct, ENVIRONMENT: 'development' });
  const pool = new Pool({ connectionString: direct, max: 1, connectionTimeoutMillis: 15000 }) as unknown as PoolLike;
  const storage = new TigrisStorage(cfg.tigris);
  try {
    if (mode === 'metadata') {
      const r = await backupMetadata(pool, 'backups');
      console.log(`Wrote ${r.notes} note records to ${r.file}`);
    } else if (mode === 'files') {
      const r = await backupFiles(pool, storage, 'backups/files');
      console.log(`Saved ${r.downloaded} PDFs and ${r.images} screenshots, already saved ${r.skipped}.`);
      if (r.problems.length) { console.error('Problems:\n' + r.problems.join('\n')); process.exitCode = 1; }
    } else {
      const r = await restoreFiles(pool, storage, arg ?? die('Usage: npm run restore:files -- <folder with the saved files>'));
      console.log(`Already in the bucket ${r.present}, restored ${r.restored}.`);
      if (r.problems.length) { console.error('Problems:\n' + r.problems.join('\n')); process.exitCode = 1; }
    }
  } finally {
    await (pool as unknown as { end(): Promise<void> }).end();
  }
} else {
  die('Usage: tsx server/scripts/backup.ts db | metadata | files | restore-files <folder>');
}
