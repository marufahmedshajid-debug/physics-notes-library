/**
 * Public feedback: mistake reports (with an optional screenshot), note requests, suggestions, anonymous votes and
 * copyright removal requests. Nobody signs in. Protection, in layers: Cloudflare Turnstile on every submission
 * (refused when it is not configured in production), per-visitor rate limits keyed by a hash of the IP address,
 * a hidden field that bots fill in, a limit on links, a duplicate check, and strict validation of uploaded images.
 */
import { z } from 'zod';
import { HttpError, json, notFound, paged, pageParam, readJson, type Ctx, type Router } from '../lib/http.js';
import { first } from '../db.js';
import { randomToken } from '../lib/crypto.js';
import { ipKey, newDeviceCookie, rateLimit, readDeviceId, spamProblem, verifyCaptcha, voterHash } from '../services/guard.js';
import { makeToken, readToken } from '../services/pdf-delivery.js';
import { assertStorageRoom, deleteQuietly } from '../services/files.js';
import { detectImage, readBodyLimited } from '../services/images.js';
import * as S from '../validation/schemas.js';

const DAY = 86400;
const validation = (fields: Record<string, string>) => new HttpError(422, 'validation', 'ফর্মের তথ্য ঠিক করুন।', fields);

async function listRequests(c: Ctx) {
  const where: string[] = [];
  const args: unknown[] = [];
  const arg = (v: unknown) => (args.push(v), `$${args.length}`);
  const device = readDeviceId(c);
  const viewer = arg(device ? voterHash(c.cfg, device) : '');
  const type = c.url.searchParams.get('type');
  if (type && ['note', 'suggestion', 'other'].includes(type)) where.push(`r.type = ${arg(type)}`);
  const status = c.url.searchParams.get('status');
  if (status && ['open', 'under_review', 'accepted', 'rejected', 'completed'].includes(status)) where.push(`r.status = ${arg(status)}`);
  const page = pageParam(c.url);
  const { rows } = await c.db.query(
    `SELECT r.id, r.type, r.subject, r.chapter, r.topic, r.description, r.status, r.vote_count, r.created_at,
            y.name AS year_name, n.id AS linked_note_id,
            EXISTS (SELECT 1 FROM note_request_votes v WHERE v.request_id = r.id AND v.voter_hash = ${viewer}) AS voted
       FROM note_requests r
       LEFT JOIN academic_years y ON y.id = r.academic_year_id
       LEFT JOIN notes n ON n.id = r.linked_note_id AND n.status = 'published'
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY r.vote_count DESC, r.created_at DESC, r.id LIMIT ${arg(21)} OFFSET ${arg((page - 1) * 20)}`,
    args,
  );
  return json(paged(rows, page));
}

const voteBody = z.object({ captchaToken: z.string().max(2048).nullish() }).strict();

async function setVote(c: Ctx, on: boolean) {
  await rateLimit(c, `vote:${ipKey(c)}`, 120, 3600);
  const id = c.params.id!;
  if (!(await first(c.db, 'SELECT 1 FROM note_requests WHERE id = $1', [id]))) throw notFound();
  let device = readDeviceId(c);
  let setCookie: string | undefined;
  if (!device) {
    if (!on) return json({ voted: false, voteCount: (await first<{ vote_count: number }>(c.db, 'SELECT vote_count FROM note_requests WHERE id = $1', [id]))?.vote_count ?? 0 });
    // First vote from this browser: prove it is a person, then hand out an anonymous voter id.
    const body = (c.req.headers.get('content-type') ?? '').includes('json') ? await readJson(c.req, voteBody) : { captchaToken: null };
    await verifyCaptcha(c, body.captchaToken);
    const fresh = newDeviceCookie(c.cfg);
    device = fresh.id;
    setCookie = fresh.header;
  }
  const hash = voterHash(c.cfg, device);
  const voteCount = await c.db.tx(async (q) => {
    // The primary key (request_id, voter_hash) makes a second vote from the same browser impossible.
    if (on) await q.query('INSERT INTO note_request_votes (request_id, voter_hash, created_at) VALUES ($1, $2, to_timestamp($3)) ON CONFLICT DO NOTHING', [id, hash, c.now]);
    else await q.query('DELETE FROM note_request_votes WHERE request_id = $1 AND voter_hash = $2', [id, hash]);
    const row = await first<{ vote_count: number }>(
      q, 'UPDATE note_requests SET vote_count = (SELECT COUNT(*)::int FROM note_request_votes WHERE request_id = $1) WHERE id = $1 RETURNING vote_count', [id]);
    return row?.vote_count ?? 0;
  });
  return json({ voted: on, voteCount }, 200, setCookie ? { 'set-cookie': setCookie } : {});
}

export function communityRoutes(r: Router) {
  // ---- Mistake reports: text and/or one screenshot, no account ----
  r.add('POST', '/api/notes/:id/reports', 'public', async (c) => {
    const body = await readJson(c.req, S.reportFields);
    const text = body.description ?? '';
    if (!text && !body.imageType) throw validation({ description: 'ভুলটি লিখুন অথবা একটি স্ক্রিনশট দিন' });
    if (text && text.length < 10) throw validation({ description: 'ভুলটি কমপক্ষে ১০ অক্ষরে বর্ণনা করুন' });
    const spam = spamProblem(text);
    if (spam) throw validation({ description: spam });
    if (body.website) return json({ id: crypto.randomUUID() }, 201); // a bot filled the hidden field: pretend it worked, store nothing
    await rateLimit(c, `report:${ipKey(c)}`, 10, DAY);
    if (body.imageType) await rateLimit(c, `reportimg:${ipKey(c)}`, 5, DAY);
    await verifyCaptcha(c, body.captchaToken);
    if (!(await first(c.db, `SELECT 1 FROM notes WHERE id = $1 AND status = 'published'`, [c.params.id]))) throw notFound();
    if (text && await first(c.db, `SELECT 1 FROM mistake_reports WHERE note_id = $1 AND description = $2 AND created_at > to_timestamp($3)`, [c.params.id, text, c.now - DAY])) {
      throw new HttpError(409, 'duplicate', 'এই রিপোর্টটি আগেই পাঠানো হয়েছে।');
    }
    const id = crypto.randomUUID();
    await c.db.query(
      `INSERT INTO mistake_reports (id, note_id, description, created_at, updated_at) VALUES ($1, $2, $3, to_timestamp($4), to_timestamp($4))`,
      [id, c.params.id, text || null, c.now]);
    if (!body.imageType) return json({ id }, 201);
    const token = makeToken(c.cfg.appSecret, 'reportimg', id, c.now + 600);
    return json({ id, upload: { path: `/api/reports/${id}/image`, token, maxBytes: c.cfg.reportImageMaxBytes } }, 201);
  });

  /** Second step of a report with a screenshot: the picture itself, as the raw request body. */
  r.add('PUT', '/api/reports/:id/image', 'public', async (c) => {
    const id = c.params.id!;
    if (readToken(c.cfg.appSecret, 'reportimg', c.req.headers.get('x-upload-token') ?? '', c.now) !== id) {
      throw new HttpError(403, 'bad_upload_token', 'আপলোডের অনুমতির মেয়াদ শেষ। রিপোর্টটি আবার পাঠান।');
    }
    await rateLimit(c, `reportimgput:${ipKey(c)}`, 20, 3600);
    await rateLimit(c, 'reportimg:global', c.cfg.reportImagesPerDay, DAY);
    const bytes = await readBodyLimited(c.req, c.cfg.reportImageMaxBytes);
    const kind = detectImage(bytes);
    const claimed = (c.req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!kind || kind.mime !== claimed) throw new HttpError(415, 'bad_image', 'শুধু PNG, JPEG বা WebP ছবি দেওয়া যাবে।');
    const row = await first<{ id: string }>(c.db, 'SELECT id FROM mistake_reports WHERE id = $1 AND image_key IS NULL', [id]);
    if (!row) throw new HttpError(409, 'invalid_state', 'এই রিপোর্টে ছবি আগেই জমা হয়েছে।');
    await assertStorageRoom(c, bytes.byteLength);
    const key = `reports/${id}/${randomToken(12)}.${kind.ext}`;
    await c.deps.storage.put(key, bytes, kind.mime);
    const res = await c.db.query('UPDATE mistake_reports SET image_key = $1, image_type = $2, image_size = $3, updated_at = to_timestamp($4) WHERE id = $5 AND image_key IS NULL', [key, kind.mime, bytes.byteLength, c.now, id]);
    if (res.count !== 1) {
      await deleteQuietly(c.deps, key);
      throw new HttpError(409, 'invalid_state', 'এই রিপোর্টে ছবি আগেই জমা হয়েছে।');
    }
    return json({ ok: true });
  });

  // ---- Requests, suggestions, votes ----
  r.add('GET', '/api/requests', 'public', (c) => listRequests(c));

  r.add('POST', '/api/requests', 'public', async (c) => {
    const body = await readJson(c.req, S.createRequest);
    const spam = spamProblem(body.topic, body.description);
    if (spam) throw validation({ description: spam });
    if (body.website) return json({ id: crypto.randomUUID() }, 201);
    await rateLimit(c, `request:${ipKey(c)}`, 8, DAY);
    await verifyCaptcha(c, body.captchaToken);
    const isNote = body.type === 'note';
    if (isNote && !(await first(c.db, 'SELECT 1 FROM academic_years WHERE id = $1', [body.academicYearId]))) throw validation({ academicYearId: 'বর্ষ নির্বাচন করুন' });
    if (await first(c.db, `SELECT 1 FROM note_requests WHERE topic = $1 AND description = $2 AND created_at > to_timestamp($3)`, [body.topic, body.description, c.now - DAY])) {
      throw new HttpError(409, 'duplicate', 'এই অনুরোধটি আগেই পাঠানো হয়েছে।');
    }
    const id = crypto.randomUUID();
    await c.db.query(
      `INSERT INTO note_requests (id, type, academic_year_id, subject, chapter, topic, description, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8), to_timestamp($8))`,
      [id, body.type, isNote ? body.academicYearId : null, isNote ? body.subject : null, isNote ? body.chapter : null, body.topic, body.description, c.now],
    );
    return json({ id }, 201);
  });

  r.add('PUT', '/api/requests/:id/vote', 'public', (c) => setVote(c, true));
  r.add('DELETE', '/api/requests/:id/vote', 'public', (c) => setVote(c, false));

  // ---- Copyright / content removal requests ----
  r.add('POST', '/api/removal-requests', 'public', async (c) => {
    const body = await readJson(c.req, S.removalRequest);
    if (body.website) return json({ ok: true }, 201);
    await rateLimit(c, `removal:${ipKey(c)}`, 5, 3600);
    await verifyCaptcha(c, body.captchaToken);
    await c.db.query(
      `INSERT INTO copyright_removal_requests (id, name, email, note_reference, reason, evidence, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7), to_timestamp($7))`,
      [crypto.randomUUID(), body.name, body.email, body.noteReference, body.reason, body.evidence, c.now],
    );
    return json({ ok: true }, 201);
  });
}

