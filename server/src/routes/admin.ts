/** Admin API. Every route here is registered as 'admin' and additionally guarded by path prefix in app.ts. */
import { HttpError, json, notFound, paged, pageParam, PAGE_SIZE, readJson, type Ctx, type Router } from '../lib/http.js';
import { first, isForeignKeyViolation, isUniqueViolation } from '../db.js';
import { audit } from '../services/guard.js';
import { normalizeText, noteSearchText, searchTokens } from '../services/search.js';
import { assertStorageRoom, cleanupExpired, completeUpload, deleteQuietly, duplicateError, findDuplicate, newPdfKey, usedStorageBytes } from '../services/files.js';
import * as S from '../validation/schemas.js';
import { intId } from './public.js';
import { statusRoutes } from './status.js';

const conflict = () => new HttpError(409, 'invalid_state', 'বর্তমান অবস্থায় এই কাজটি করা যাবে না। পৃষ্ঠাটি রিফ্রেশ করুন।');

interface Transition {
  from: string[];
  to: string;
  stamp?: 'approved_at' | 'published_at' | 'removed_at';
}
/** Pending -> Approved -> Published, plus Rejected and Removed. Nothing becomes public except via `publish`. */
const TRANSITIONS: Record<string, Transition> = {
  approve: { from: ['pending'], to: 'approved', stamp: 'approved_at' },
  publish: { from: ['approved'], to: 'published', stamp: 'published_at' },
  unpublish: { from: ['published'], to: 'approved' },
  reject: { from: ['pending', 'approved'], to: 'rejected' },
  remove: { from: ['approved', 'published'], to: 'removed', stamp: 'removed_at' },
  restore: { from: ['rejected', 'removed'], to: 'pending' },
};

const SEARCH_FULL = (own: string, subject: string, chapter: string, year: string) =>
  `${own} || ' ' || (SELECT search_text FROM subjects WHERE id = ${subject}) || ' ' || (SELECT search_text FROM chapters WHERE id = ${chapter}) || ' ' || (SELECT search_text FROM academic_years WHERE id = ${year})`;
const REBUILD_SEARCH_FULL = `UPDATE notes SET search_full = ${SEARCH_FULL('search_own', 'notes.subject_id', 'notes.chapter_id', 'notes.academic_year_id')}`;

async function uniqueGuard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, 'duplicate', 'এই নামে আগে থেকেই আছে।');
    if (isForeignKeyViolation(err)) throw new HttpError(409, 'in_use', 'এর অধীনে তথ্য আছে, অথবা নির্বাচিত আইটেমটি নেই।');
    throw err;
  }
}

const NOTE_COLS = (b: S.NoteInput) => [b.noteTitle, b.questionTitle, b.academicYearId, b.subjectId, b.chapterId, b.topic, b.paperCode, b.sourceType, b.sourceDetails, b.referenceDetails, b.originalAuthor, b.collegeName];

export function adminRoutes(r: Router) {
  r.add('GET', '/api/admin/overview', 'admin', async (c) => {
    await cleanupExpired(c);
    const counts = await first<Record<string, number>>(c.db,
      `SELECT (SELECT COUNT(*)::int FROM admins WHERE NOT disabled) AS admins,
              (SELECT COUNT(*)::int FROM notes WHERE status = 'published') AS published,
              (SELECT COUNT(*)::int FROM notes WHERE status = 'pending') AS pending,
              (SELECT COUNT(*)::int FROM notes WHERE status = 'approved') AS approved,
              (SELECT COUNT(*)::int FROM notes WHERE status = 'rejected') AS rejected,
              (SELECT COUNT(*)::int FROM notes WHERE storage_key IS NOT NULL) AS stored_pdfs,
              (SELECT COALESCE(SUM(file_size), 0)::float8 FROM notes WHERE storage_key IS NOT NULL) AS pdf_bytes,
              (SELECT COALESCE(SUM(view_count), 0)::int FROM notes) AS views,
              (SELECT COUNT(*)::int FROM mistake_reports WHERE description IS NOT NULL OR image_key IS NOT NULL) AS reports,
              (SELECT COUNT(*)::int FROM mistake_reports WHERE status IN ('open', 'reviewing') AND (description IS NOT NULL OR image_key IS NOT NULL)) AS reports_open,
              (SELECT COUNT(*)::int FROM note_requests WHERE status = 'open' AND type <> 'suggestion') AS requests_open,
              (SELECT COUNT(*)::int FROM note_requests WHERE status = 'open' AND type = 'suggestion') AS suggestions_open,
              (SELECT COUNT(*)::int FROM note_request_votes) AS votes,
              (SELECT COUNT(*)::int FROM copyright_removal_requests WHERE status IN ('open', 'reviewing')) AS removals_open`);
    return json({
      ...counts,
      estimatedBytes: await usedStorageBytes(c.db),
      storageLimitBytes: c.cfg.tigrisStorageLimitBytes,
      providerMetrics: null, // Compute hours, transfer and request counts are not exposed to this app; see /admin/status.
    });
  });

  statusRoutes(r);

  // ---- Notes ----
  r.add('GET', '/api/admin/notes', 'admin', async (c) => {
    const page = pageParam(c.url);
    const where = ["n.status <> 'uploading'"];
    const args: unknown[] = [];
    const arg = (v: unknown) => (args.push(v), `$${args.length}`);
    const status = c.url.searchParams.get('status');
    if (status && ['pending', 'approved', 'published', 'rejected', 'removed'].includes(status)) where.push(`n.status = ${arg(status)}`);
    for (const t of searchTokens((c.url.searchParams.get('q') ?? '').slice(0, 200))) where.push(`strpos(n.search_full, ${arg(t)}) > 0`);
    const { rows } = await c.db.query(
      `SELECT n.id, n.note_title, n.question_title, n.topic, n.paper_code, n.source_type, n.source_details, n.reference_details,
              n.original_author, n.college_name, n.academic_year_id, n.subject_id, n.chapter_id, n.file_size, n.status,
              n.reject_reason, n.created_at, n.published_at, n.view_count,
              (n.storage_key IS NOT NULL) AS has_file, (n.pending_key IS NOT NULL) AS has_pending,
              s.name AS subject_name, c.name AS chapter_name, y.name AS year_name,
              n.uploaded_by_name AS uploaded_by
         FROM notes n JOIN subjects s ON s.id = n.subject_id JOIN chapters c ON c.id = n.chapter_id
         JOIN academic_years y ON y.id = n.academic_year_id
        WHERE ${where.join(' AND ')}
        ORDER BY n.created_at DESC, n.id LIMIT ${arg(PAGE_SIZE + 1)} OFFSET ${arg((page - 1) * PAGE_SIZE)}`, args);
    return json(paged(rows, page));
  });

  for (const action of Object.keys(TRANSITIONS)) {
    r.add('POST', `/api/admin/notes/:id/${action}`, 'admin', async (c) => {
      const me = (await c.requireAdmin()).id;
      const t = TRANSITIONS[action]!;
      const reason = action === 'reject' ? (await readJson(c.req, S.rejectNote)).reason : null;
      const args: unknown[] = [t.to, c.now, reason, c.params.id];
      const set = ['status = $1', 'updated_at = to_timestamp($2)', 'reject_reason = $3'];
      if (t.stamp) set.push(`${t.stamp} = to_timestamp($2)`);
      const fromList = t.from.map((s) => (args.push(s), `$${args.length}`)).join(', ');
      const status = await c.db.tx(async (q) => {
        const res = await q.query(`UPDATE notes SET ${set.join(', ')} WHERE id = $4 AND storage_key IS NOT NULL AND status IN (${fromList})`, args);
        if (res.count !== 1) throw conflict();
        await audit(q, c.now, me, `note.${action}`, 'note', c.params.id!, reason ? { reason } : undefined);
        return t.to;
      });
      return json({ status });
    });
  }

  r.add('PATCH', '/api/admin/notes/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const b = await readJson(c.req, S.editNote);
    const own = noteSearchText({ question_title: b.questionTitle, note_title: b.noteTitle, topic: b.topic, paper_code: b.paperCode });
    const valid = await first(c.db, `SELECT 1 FROM chapters c JOIN subjects s ON s.id = c.subject_id WHERE c.id = $1 AND s.id = $2 AND s.academic_year_id = $3`, [b.chapterId, b.subjectId, b.academicYearId]);
    if (!valid) throw new HttpError(422, 'validation', 'ফর্মের তথ্য ঠিক করুন।', { chapterId: 'বর্ষ, বিষয় ও অধ্যায় মিলছে না' });
    await c.db.tx(async (q) => {
      const res = await q.query(
        `UPDATE notes SET note_title = $1, question_title = $2, academic_year_id = $3, subject_id = $4, chapter_id = $5, topic = $6,
            paper_code = $7, source_type = $8, source_details = $9, reference_details = $10, original_author = $11, college_name = $12,
            search_own = $13, search_full = ${SEARCH_FULL('$13::text', '$4::int', '$5::int', '$3::int')}, updated_at = to_timestamp($14)
          WHERE id = $15 AND status <> 'uploading'`,
        [...NOTE_COLS(b), own, c.now, c.params.id]);
      if (res.count < 1) throw notFound();
      await audit(q, c.now, me, 'note.edit', 'note', c.params.id!);
    });
    return json({ ok: true });
  });

  /** Permanently deletes a note that is not published (unpublish or remove it first). */
  r.add('DELETE', '/api/admin/notes/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const keys = await c.db.tx(async (q) => {
      const note = await first<{ status: string; storage_key: string | null; pending_key: string | null }>(q, 'SELECT status, storage_key, pending_key FROM notes WHERE id = $1 FOR UPDATE', [c.params.id]);
      if (!note) throw notFound();
      if (note.status === 'published') throw new HttpError(409, 'still_published', 'আগে নোটটি আনপাবলিশ করুন।');
      const images = (await q.query<{ image_key: string }>('DELETE FROM mistake_reports WHERE note_id = $1 RETURNING image_key', [c.params.id])).rows.map((r) => r.image_key);
      await q.query('UPDATE note_requests SET linked_note_id = NULL WHERE linked_note_id = $1', [c.params.id]);
      await q.query('DELETE FROM notes WHERE id = $1', [c.params.id]);
      await audit(q, c.now, me, 'note.delete', 'note', c.params.id!);
      return [note.storage_key, note.pending_key, ...images];
    });
    await deleteQuietly(c.deps, ...keys); // after the commit: a deleted note can never be fetched again
    return json({ ok: true });
  });

  /** Frees the storage of a rejected or removed note but keeps its record. */
  r.add('DELETE', '/api/admin/notes/:id/file', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const note = await first<{ storage_key: string }>(c.db, `SELECT storage_key FROM notes WHERE id = $1 AND status IN ('rejected', 'removed') AND storage_key IS NOT NULL`, [c.params.id]);
    if (!note) throw conflict();
    await c.db.tx(async (q) => {
      const res = await q.query(`UPDATE notes SET storage_key = NULL, etag = NULL, file_size = NULL, checksum = NULL, updated_at = to_timestamp($1) WHERE id = $2 AND status IN ('rejected', 'removed') AND storage_key = $3`, [c.now, c.params.id, note.storage_key]);
      if (res.count !== 1) throw conflict();
      await audit(q, c.now, me, 'note.purge_file', 'note', c.params.id!);
    });
    await deleteQuietly(c.deps, note.storage_key);
    return json({ ok: true });
  });

  // ---- Uploads and replacements (direct to Tigris with a signed PUT, then verified) ----
  async function stage(c: Ctx, id: string, fileSize: number, sha256: string, allowDuplicate: boolean | undefined, current: number) {
    await assertStorageRoom(c, fileSize, current);
    if (!allowDuplicate) {
      const dup = await findDuplicate(c.db, sha256, id);
      if (dup) throw duplicateError(dup);
    }
    const key = newPdfKey(id);
    const put = await c.deps.storage.presignPut(key, c.cfg.uploadUrlTtl);
    return { key, put };
  }

  r.add('POST', '/api/admin/uploads', 'admin', async (c) => {
    const admin = await c.requireAdmin();
    const me = admin.id;
    const b = await readJson(c.req, S.createUpload);
    await cleanupExpired(c);
    const id = crypto.randomUUID();
    const { key, put } = await stage(c, id, b.fileSize, b.sha256, b.allowDuplicate, 0);
    const own = noteSearchText({ question_title: b.questionTitle, note_title: b.noteTitle, topic: b.topic, paper_code: b.paperCode });
    // INSERT ... SELECT only inserts if the chapter really belongs to that subject and year.
    const res = await c.db.query(
      `INSERT INTO notes (id, note_title, question_title, academic_year_id, subject_id, chapter_id, topic, paper_code,
          source_type, source_details, reference_details, original_author, uploaded_by_admin_id, uploaded_by_name, college_name,
          status, search_own, search_full, pending_key, pending_size, pending_checksum, pending_at, created_at, updated_at)
       SELECT $1, $2, $3, y.id, s.id, c.id, $4, $5, $6, $7, $8, $9, $10, $20, $11, 'uploading', $12,
              $12 || ' ' || s.search_text || ' ' || c.search_text || ' ' || y.search_text, $13, $14, $15, to_timestamp($16), to_timestamp($16), to_timestamp($16)
         FROM chapters c JOIN subjects s ON s.id = c.subject_id JOIN academic_years y ON y.id = s.academic_year_id
        WHERE c.id = $17 AND s.id = $18 AND y.id = $19`,
      [id, b.noteTitle, b.questionTitle, b.topic, b.paperCode, b.sourceType, b.sourceDetails, b.referenceDetails, b.originalAuthor, me, b.collegeName,
        own, key, b.fileSize, b.sha256, c.now, b.chapterId, b.subjectId, b.academicYearId, admin.name]);
    if (res.count !== 1) throw new HttpError(422, 'validation', 'ফর্মের তথ্য ঠিক করুন।', { chapterId: 'বর্ষ, বিষয় ও অধ্যায় মিলছে না' });
    return json({ id, upload: put, proxyPath: `/api/admin/uploads/${id}/file`, relayMaxBytes: c.cfg.relayMaxBytes }, 201);
  });

  r.add('POST', '/api/admin/notes/:id/replace', 'admin', async (c) => {
    await c.requireAdmin();
    const b = await readJson(c.req, S.replaceFile);
    const note = await first<{ status: string; file_size: number | null; pending_key: string | null }>(c.db, 'SELECT status, file_size, pending_key FROM notes WHERE id = $1', [c.params.id]);
    if (!note || note.status === 'uploading') throw notFound();
    const { key, put } = await stage(c, c.params.id!, b.fileSize, b.sha256, b.allowDuplicate, note.file_size ?? 0);
    const res = await c.db.query(
      `UPDATE notes SET pending_key = $1, pending_size = $2, pending_checksum = $3, pending_at = to_timestamp($4)
        WHERE id = $5 AND status <> 'uploading' AND pending_key IS NOT DISTINCT FROM $6`, [key, b.fileSize, b.sha256, c.now, c.params.id, note.pending_key]);
    if (res.count !== 1) throw conflict();
    await deleteQuietly(c.deps, note.pending_key); // a previous unfinished replacement
    return json({ id: c.params.id, upload: put, proxyPath: `/api/admin/uploads/${c.params.id}/file`, relayMaxBytes: c.cfg.relayMaxBytes });
  });

  /** Fallback when the browser cannot PUT to Tigris directly (for example CORS): the API relays the file. Limited by the Vercel request-body cap. */
  r.add('PUT', '/api/admin/uploads/:id/file', 'admin', async (c) => {
    await c.requireAdmin();
    const note = await first<{ pending_key: string | null; pending_size: number | null; pending_checksum: string | null }>(c.db, 'SELECT pending_key, pending_size, pending_checksum FROM notes WHERE id = $1', [c.params.id]);
    if (!note?.pending_key || !note.pending_size) throw conflict();
    if ((c.req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/pdf') throw new HttpError(415, 'not_pdf', 'শুধু PDF ফাইল আপলোড করা যাবে।');
    const declared = Number(c.req.headers.get('content-length') ?? NaN);
    if (!Number.isSafeInteger(declared) || declared !== note.pending_size) throw new HttpError(422, 'size_mismatch', 'ফাইলের আকার মিলছে না।');
    if (declared > c.cfg.relayMaxBytes) {
      throw new HttpError(413, 'too_large_for_relay', 'এই ফাইলটি সরাসরি আপলোড করতে হবে (বাকেটের CORS সেটিং দেখুন)।');
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength !== note.pending_size) throw new HttpError(422, 'upload_incomplete', 'আপলোড সম্পূর্ণ হয়নি। আবার চেষ্টা করুন।');
    await c.deps.storage.put(note.pending_key, bytes, 'application/pdf');
    return json({ ok: true });
  });

  r.add('POST', '/api/admin/uploads/:id/complete', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    return json(await completeUpload(c, c.params.id!, me));
  });

  /** Abandons a staged upload or replacement. A live, approved PDF is never touched. */
  r.add('DELETE', '/api/admin/uploads/:id', 'admin', async (c) => {
    await c.requireAdmin();
    const note = await first<{ status: string; pending_key: string | null }>(c.db, 'SELECT status, pending_key FROM notes WHERE id = $1', [c.params.id]);
    if (!note) throw notFound();
    if (note.status === 'uploading') await c.db.query(`DELETE FROM notes WHERE id = $1 AND status = 'uploading'`, [c.params.id]);
    else await c.db.query('UPDATE notes SET pending_key = NULL, pending_size = NULL, pending_checksum = NULL, pending_at = NULL WHERE id = $1', [c.params.id]);
    await deleteQuietly(c.deps, note.pending_key);
    return json({ ok: true });
  });

  // ---- Mistake reports (public submissions; a screenshot is shown only here, to administrators) ----
  r.add('GET', '/api/admin/reports', 'admin', async (c) => {
    const page = pageParam(c.url);
    const status = c.url.searchParams.get('status');
    const ok = status && ['open', 'reviewing', 'resolved', 'rejected'].includes(status);
    const args: unknown[] = [];
    const arg = (v: unknown) => (args.push(v), `$${args.length}`);
    const { rows } = await c.db.query(
      `SELECT p.id, p.description, p.status, p.created_at, p.note_id, n.question_title, n.status AS note_status,
              (p.image_key IS NOT NULL) AS has_image
         FROM mistake_reports p JOIN notes n ON n.id = p.note_id
        WHERE (p.description IS NOT NULL OR p.image_key IS NOT NULL) ${ok ? `AND p.status = ${arg(status)}` : ''}
        ORDER BY p.created_at DESC, p.id LIMIT ${arg(PAGE_SIZE + 1)} OFFSET ${arg((page - 1) * PAGE_SIZE)}`, args);
    return json(paged(rows, page));
  });

  /** The screenshot of a report, served inline to the signed-in administrator only. */
  r.add('GET', '/api/admin/reports/:id/image', 'admin', async (c) => {
    const rep = await first<{ image_key: string; image_type: string }>(c.db, 'SELECT image_key, image_type FROM mistake_reports WHERE id = $1 AND image_key IS NOT NULL', [c.params.id]);
    if (!rep) throw notFound();
    const upstream = await c.deps.storage.get(rep.image_key);
    if (!upstream.ok || !upstream.body) throw new HttpError(502, 'storage_error', 'ছবিটি এখন আনা যাচ্ছে না।');
    return new Response(upstream.body, {
      headers: {
        'content-type': rep.image_type, 'content-disposition': 'inline', 'cache-control': 'private, no-store',
        'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-origin',
      },
    });
  });

  r.add('PATCH', '/api/admin/reports/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const { status } = await readJson(c.req, S.updateReport);
    await c.db.tx(async (q) => {
      const res = await q.query('UPDATE mistake_reports SET status = $1, updated_at = to_timestamp($2) WHERE id = $3', [status, c.now, c.params.id]);
      if (res.count !== 1) throw notFound();
      await audit(q, c.now, me, `report.${status}`, 'report', c.params.id!);
    });
    return json({ ok: true });
  });

  r.add('DELETE', '/api/admin/reports/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const key = await c.db.tx(async (q) => {
      const row = await first<{ image_key: string | null }>(q, 'DELETE FROM mistake_reports WHERE id = $1 RETURNING image_key', [c.params.id]);
      if (!row) throw notFound();
      await audit(q, c.now, me, 'report.delete', 'report', c.params.id!);
      return row.image_key;
    });
    await deleteQuietly(c.deps, key);
    return json({ ok: true });
  });

  // ---- Note requests and suggestions ----
  r.add('PATCH', '/api/admin/requests/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const body = await readJson(c.req, S.updateRequest);
    let linked: string | null = null;
    if (body.status === 'completed' && body.linkedNoteId) {
      // Accept either a bare note id or a pasted /notes/<id> link.
      linked = body.linkedNoteId.replace(/^.*\/notes\//, '').replace(/[/?#].*$/, '');
      if (!(await first(c.db, `SELECT 1 FROM notes WHERE id = $1 AND status = 'published'`, [linked]))) {
        throw new HttpError(422, 'validation', 'ফর্মের তথ্য ঠিক করুন।', { linkedNoteId: 'এই লিংকে কোনো প্রকাশিত নোট নেই' });
      }
    }
    await c.db.tx(async (q) => {
      const res = await q.query('UPDATE note_requests SET status = $1, linked_note_id = $2, updated_at = to_timestamp($3) WHERE id = $4', [body.status, linked, c.now, c.params.id]);
      if (res.count !== 1) throw notFound();
      await audit(q, c.now, me, `request.${body.status}`, 'request', c.params.id!, linked ? { linked } : undefined);
    });
    return json({ ok: true });
  });

  r.add('DELETE', '/api/admin/requests/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    await c.db.tx(async (q) => {
      if ((await q.query('DELETE FROM note_requests WHERE id = $1', [c.params.id])).count < 1) throw notFound();
      await audit(q, c.now, me, 'request.delete', 'request', c.params.id!);
    });
    return json({ ok: true });
  });

  // ---- Copyright removal requests ----
  r.add('GET', '/api/admin/removal-requests', 'admin', async (c) => {
    const page = pageParam(c.url);
    const { rows } = await c.db.query('SELECT * FROM copyright_removal_requests ORDER BY created_at DESC, id LIMIT $1 OFFSET $2', [PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
    return json(paged(rows, page));
  });

  r.add('PATCH', '/api/admin/removal-requests/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const body = await readJson(c.req, S.updateRemoval);
    await c.db.tx(async (q) => {
      const res = await q.query('UPDATE copyright_removal_requests SET status = $1, admin_note = $2, updated_at = to_timestamp($3) WHERE id = $4', [body.status, body.adminNote, c.now, c.params.id]);
      if (res.count !== 1) throw notFound();
      await audit(q, c.now, me, `removal_request.${body.status}`, 'removal_request', c.params.id!);
    });
    return json({ ok: true });
  });

  // ---- Academic years, subjects, chapters ----
  r.add('POST', '/api/admin/years', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const b = await readJson(c.req, S.yearBody);
    const id = await uniqueGuard(() => c.db.tx(async (q) => {
      const row = await first<{ id: number }>(q, 'INSERT INTO academic_years (name, sort_order, search_text) VALUES ($1, $2, $3) RETURNING id', [b.name, b.sortOrder, normalizeText(b.name)]);
      await audit(q, c.now, me, 'year.create', 'year', row!.id, { name: b.name });
      return row!.id;
    }));
    return json({ id }, 201);
  });

  r.add('PATCH', '/api/admin/years/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const id = intId(c.params.id!);
    const b = await readJson(c.req, S.yearBody);
    await uniqueGuard(() => c.db.tx(async (q) => {
      const res = await q.query('UPDATE academic_years SET name = $1, sort_order = $2, search_text = $3 WHERE id = $4', [b.name, b.sortOrder, normalizeText(b.name), id]);
      if (res.count < 1) throw notFound();
      await q.query(`${REBUILD_SEARCH_FULL} WHERE academic_year_id = $1`, [id]);
      await audit(q, c.now, me, 'year.update', 'year', id, { name: b.name });
    }));
    return json({ ok: true });
  });

  r.add('POST', '/api/admin/subjects', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const b = await readJson(c.req, S.subjectBody);
    const id = await uniqueGuard(() => c.db.tx(async (q) => {
      const row = await first<{ id: number }>(q, 'INSERT INTO subjects (academic_year_id, name, sort_order, search_text, created_at) VALUES ($1, $2, $3, $4, to_timestamp($5)) RETURNING id', [b.academicYearId, b.name, b.sortOrder, normalizeText(b.name), c.now]);
      await audit(q, c.now, me, 'subject.create', 'subject', row!.id, { name: b.name });
      return row!.id;
    }));
    return json({ id }, 201);
  });

  r.add('PATCH', '/api/admin/subjects/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const id = intId(c.params.id!);
    const b = await readJson(c.req, S.subjectBody);
    const current = await first<{ academic_year_id: number }>(c.db, 'SELECT academic_year_id FROM subjects WHERE id = $1', [id]);
    if (!current) throw notFound();
    if (current.academic_year_id !== b.academicYearId) throw new HttpError(409, 'in_use', 'বিষয়টির বর্ষ পরিবর্তন করা যাবে না। নতুন বিষয় তৈরি করুন।');
    await uniqueGuard(() => c.db.tx(async (q) => {
      await q.query('UPDATE subjects SET name = $1, sort_order = $2, search_text = $3 WHERE id = $4', [b.name, b.sortOrder, normalizeText(b.name), id]);
      await q.query(`${REBUILD_SEARCH_FULL} WHERE subject_id = $1`, [id]);
      await audit(q, c.now, me, 'subject.update', 'subject', id, { name: b.name });
    }));
    return json({ ok: true });
  });

  r.add('POST', '/api/admin/chapters', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const b = await readJson(c.req, S.chapterBody);
    const id = await uniqueGuard(() => c.db.tx(async (q) => {
      const row = await first<{ id: number }>(q, 'INSERT INTO chapters (subject_id, name, sort_order, search_text, created_at) VALUES ($1, $2, $3, $4, to_timestamp($5)) RETURNING id', [b.subjectId, b.name, b.sortOrder, normalizeText(b.name), c.now]);
      await audit(q, c.now, me, 'chapter.create', 'chapter', row!.id, { name: b.name });
      return row!.id;
    }));
    return json({ id }, 201);
  });

  r.add('PATCH', '/api/admin/chapters/:id', 'admin', async (c) => {
    const me = (await c.requireAdmin()).id;
    const id = intId(c.params.id!);
    const b = await readJson(c.req, S.chapterBody);
    const current = await first<{ subject_id: number }>(c.db, 'SELECT subject_id FROM chapters WHERE id = $1', [id]);
    if (!current) throw notFound();
    if (current.subject_id !== b.subjectId) throw new HttpError(409, 'in_use', 'অধ্যায়টির বিষয় পরিবর্তন করা যাবে না। নতুন অধ্যায় তৈরি করুন।');
    await uniqueGuard(() => c.db.tx(async (q) => {
      await q.query('UPDATE chapters SET name = $1, sort_order = $2, search_text = $3 WHERE id = $4', [b.name, b.sortOrder, normalizeText(b.name), id]);
      await q.query(`${REBUILD_SEARCH_FULL} WHERE chapter_id = $1`, [id]);
      await audit(q, c.now, me, 'chapter.update', 'chapter', id, { name: b.name });
    }));
    return json({ ok: true });
  });

  for (const [path, table, label] of [['years', 'academic_years', 'year'], ['subjects', 'subjects', 'subject'], ['chapters', 'chapters', 'chapter']] as const) {
    r.add('DELETE', `/api/admin/${path}/:id`, 'admin', async (c) => {
      const me = (await c.requireAdmin()).id;
      const id = intId(c.params.id!);
      // Foreign keys refuse the delete while subjects, chapters or notes still point here.
      await uniqueGuard(() => c.db.tx(async (q) => {
        if ((await q.query(`DELETE FROM ${table} WHERE id = $1`, [id])).count < 1) throw notFound();
        await audit(q, c.now, me, `${label}.delete`, label, id);
      }));
      return json({ ok: true });
    });
  }

  // ---- Activity log ----
  r.add('GET', '/api/admin/activity', 'admin', async (c) => {
    const page = pageParam(c.url);
    const { rows } = await c.db.query(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.details, a.created_at, ad.name AS actor
         FROM audit_logs a LEFT JOIN admins ad ON ad.id = a.actor_id
        ORDER BY a.id DESC LIMIT $1 OFFSET $2`, [PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
    return json(paged(rows, page));
  });
}
