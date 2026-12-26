/**
 * Backup and restore helpers (used by server/scripts/backup.ts). They work on any PoolLike and Storage, so they are
 * tested here against a local PostgreSQL and a local S3-compatible server.
 *
 *   - metadata:  a JSON file of every note's record (title, subject, chapter, storage key, size, SHA-256, status ...),
 *                the subject tree, and the public reports, note requests, suggestions and votes
 *   - files:     every stored PDF and every report screenshot, read with the server's own credentials into a local
 *                folder and checked against the SHA-256 / size kept in the database
 *   - restore:   uploads back the PDFs and screenshots that are missing from the bucket
 *
 * The full database is exported with pg_dump (see docs/BACKUP-RESTORE.md; the dump contains the administrators' password
 * hashes, so keep it private). No copy of the PDFs is ever kept in Tigris.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PoolLike } from './db.js';
import { createDb } from './db.js';
import type { Storage } from './storage/types.js';

export interface StoredNote { id: string; storage_key: string; file_size: number; checksum: string; question_title: string; status: string }
export interface StoredImage { id: string; image_key: string; image_size: number }

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

async function storedNotes(pool: PoolLike): Promise<StoredNote[]> {
  const db = createDb(pool);
  const { rows } = await db.query<StoredNote>(
    `SELECT id, storage_key, file_size::float8 AS file_size, checksum, question_title, status FROM notes WHERE storage_key IS NOT NULL ORDER BY created_at, id`);
  return rows;
}

async function storedImages(pool: PoolLike): Promise<StoredImage[]> {
  const db = createDb(pool);
  const { rows } = await db.query<StoredImage>(
    `SELECT id, image_key, image_size::float8 AS image_size FROM mistake_reports WHERE image_key IS NOT NULL ORDER BY created_at, id`);
  return rows;
}

export async function backupMetadata(pool: PoolLike, outDir: string, now = new Date()): Promise<{ file: string; notes: number }> {
  const db = createDb(pool);
  const notes = (await db.query(`SELECT * FROM notes WHERE status <> 'uploading' ORDER BY created_at, id`)).rows
    .map((n) => ({ ...n, search_own: undefined, search_full: undefined })); // derived columns, rebuilt on restore
  const taxonomy = {
    years: (await db.query('SELECT * FROM academic_years ORDER BY id')).rows,
    subjects: (await db.query('SELECT * FROM subjects ORDER BY id')).rows,
    chapters: (await db.query('SELECT * FROM chapters ORDER BY id')).rows,
  };
  // Public submissions. Votes keep only the one-way voter hash (no IP address, no account).
  const community = {
    reports: (await db.query('SELECT * FROM mistake_reports ORDER BY created_at, id')).rows,
    requests: (await db.query('SELECT * FROM note_requests ORDER BY created_at, id')).rows,
    votes: (await db.query('SELECT * FROM note_request_votes ORDER BY request_id, voter_hash')).rows,
  };
  await mkdir(outDir, { recursive: true });
  const file = join(outDir, `metadata-${now.toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ exportedAt: now.toISOString(), taxonomy, notes, community }, null, 2));
  return { file, notes: notes.length };
}

export interface FilesReport { downloaded: number; skipped: number; images: number; problems: string[] }

/** Reads one object with the server's own credentials (this is a maintenance script, not a public route). */
async function readObject(storage: Storage, key: string): Promise<Uint8Array> {
  const res = await storage.get(key);
  if (!res.ok) throw new Error(`storage answered HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Saves each PDF and each report screenshot once (files already present and matching are skipped). */
export async function backupFiles(pool: PoolLike, storage: Storage, outDir: string): Promise<FilesReport> {
  const report: FilesReport = { downloaded: 0, skipped: 0, images: 0, problems: [] };
  await mkdir(outDir, { recursive: true });
  for (const n of await storedNotes(pool)) {
    const target = join(outDir, `${n.id}.pdf`);
    try {
      const existing = await readFile(target).catch(() => null);
      if (existing && sha256(existing) === n.checksum) { report.skipped++; continue; }
      const bytes = await readObject(storage, n.storage_key);
      if (sha256(bytes) !== n.checksum) { report.problems.push(`${n.id}: downloaded file does not match the checksum in the database`); continue; }
      await writeFile(target, bytes);
      report.downloaded++;
    } catch (err) {
      report.problems.push(`${n.id}: ${(err as Error).message}`);
    }
  }
  const imgDir = join(outDir, 'report-images');
  for (const img of await storedImages(pool)) {
    try {
      await mkdir(imgDir, { recursive: true });
      const target = join(imgDir, img.id);
      const existing = await readFile(target).catch(() => null);
      if (existing && existing.byteLength === img.image_size) { report.skipped++; continue; }
      const bytes = await readObject(storage, img.image_key);
      if (bytes.byteLength !== img.image_size) { report.problems.push(`report ${img.id}: screenshot size differs from the database; not saved`); continue; }
      await writeFile(target, bytes);
      report.images++;
    } catch (err) {
      report.problems.push(`report ${img.id}: ${(err as Error).message}`);
    }
  }
  return report;
}

export interface RestoreReport { present: number; restored: number; problems: string[] }

/** Puts back every PDF that the database refers to but the bucket does not have. Existing objects are never overwritten. */
export async function restoreFiles(pool: PoolLike, storage: Storage, fromDir: string): Promise<RestoreReport> {
  const report: RestoreReport = { present: 0, restored: 0, problems: [] };
  for (const n of await storedNotes(pool)) {
    try {
      if (await storage.head(n.storage_key)) { report.present++; continue; }
      const bytes = await readFile(join(fromDir, `${n.id}.pdf`)).catch(() => null);
      if (!bytes) { report.problems.push(`${n.id}: missing in the bucket and no backup file in ${fromDir}`); continue; }
      if (sha256(bytes) !== n.checksum) { report.problems.push(`${n.id}: backup file does not match the checksum in the database; not restored`); continue; }
      await storage.put(n.storage_key, new Uint8Array(bytes), 'application/pdf');
      report.restored++;
    } catch (err) {
      report.problems.push(`${n.id}: ${(err as Error).message}`);
    }
  }
  for (const img of await storedImages(pool)) {
    try {
      if (await storage.head(img.image_key)) { report.present++; continue; }
      const bytes = await readFile(join(fromDir, 'report-images', img.id)).catch(() => null);
      if (!bytes || bytes.byteLength !== img.image_size) { report.problems.push(`report ${img.id}: screenshot missing in the bucket and no matching backup file`); continue; }
      const type = (await createDb(pool).query<{ image_type: string }>('SELECT image_type FROM mistake_reports WHERE id = $1', [img.id])).rows[0]?.image_type ?? 'image/png';
      await storage.put(img.image_key, new Uint8Array(bytes), type);
      report.restored++;
    } catch (err) {
      report.problems.push(`report ${img.id}: ${(err as Error).message}`);
    }
  }
  return report;
}
