/**
 * Reading a PDF. There is no download route and no link to the storage bucket anywhere in this app.
 *
 *   POST /api/notes/:id/viewer   (public)  -> a reading link that lives for VIEW_TOKEN_TTL_SECONDS, for ONE published note
 *   GET  /api/pdf/:token          (public)  -> 206 with at most PDF_MAX_RANGE_KB bytes of that note; no Range header = refused
 *
 * Every piece is re-checked against the database, so unpublishing a note stops the next request. The administrator's
 * preview of a pending note uses the same piece-by-piece answer, authorised by the session cookie instead of a token.
 * Browsers that merely navigate to the address (address bar, a link, an iframe) are refused by their Sec-Fetch headers.
 * None of this can stop a person who can read the pages from saving them; see docs/SECURITY-TESTING.md.
 */
import { HttpError, json, notFound, type Ctx, type Router } from '../lib/http.js';
import { first } from '../db.js';
import { firstInWindow, ipKey, rateLimit } from '../services/guard.js';
import { makeToken, parseRange, readToken } from '../services/pdf-delivery.js';

interface FileRow { id: string; storage_key: string; file_size: number; status: string }

async function loadFile(c: Ctx, id: string, admin: boolean): Promise<FileRow> {
  const note = await first<FileRow>(c.db, 'SELECT id, storage_key, file_size, status FROM notes WHERE id = $1 AND storage_key IS NOT NULL', [id]);
  if (!note || note.status === 'uploading') throw notFound();
  if (!admin && note.status !== 'published') throw notFound(); // indistinguishable from "does not exist"
  return note;
}

/** Refuses a plain visit to the address; the viewer's own requests are fetch() calls from this site. */
function assertViewerRequest(c: Ctx): void {
  const h = c.req.headers;
  const dest = h.get('sec-fetch-dest');
  const refuse = h.get('sec-fetch-mode') === 'navigate' || ['document', 'iframe', 'frame', 'embed', 'object'].includes(dest ?? '') || (h.has('sec-fetch-site') && h.get('sec-fetch-site') !== 'same-origin');
  if (refuse) throw new HttpError(403, 'viewer_only', 'এই PDF শুধু ওয়েবসাইটের ভিউয়ারে পড়া যায়।');
}

async function serveRange(c: Ctx, note: FileRow): Promise<Response> {
  assertViewerRequest(c);
  const range = parseRange(c.req.headers.get('range'), note.file_size, c.cfg.maxRangeBytes);
  if (range === null) {
    throw new HttpError(416, 'range_required', 'এই PDF শুধু ওয়েবসাইটের ভিউয়ারে পড়া যায়।', undefined, { 'content-range': `bytes */${note.file_size}` });
  }
  if (range === 'unsatisfiable') {
    throw new HttpError(416, 'range_not_satisfiable', 'অনুরোধ করা অংশ নেই।', undefined, { 'content-range': `bytes */${note.file_size}` });
  }
  const upstream = await c.deps.storage.get(note.storage_key, `bytes=${range.start}-${range.end}`);
  if (upstream.status !== 206 || !upstream.body) {
    await upstream.body?.cancel().catch(() => {});
    console.error('Storage did not answer a range request with 206', note.id, upstream.status);
    throw new HttpError(502, 'storage_error', 'PDF এখন আনা যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।');
  }
  return new Response(upstream.body, {
    status: 206,
    headers: {
      'content-type': 'application/pdf',
      'content-range': `bytes ${range.start}-${range.end}/${note.file_size}`,
      'content-length': String(range.end - range.start + 1),
      'accept-ranges': 'bytes',
      'content-disposition': 'inline',
      'cache-control': 'private, no-store',
      'cross-origin-resource-policy': 'same-origin',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
}

export function fileRoutes(r: Router) {
  r.add('POST', '/api/notes/:id/viewer', 'public', async (c) => {
    await rateLimit(c, `viewer:${ipKey(c)}`, 300, 3600);
    const note = await loadFile(c, c.params.id!, false);
    if (await firstInWindow(c, `count:view:${ipKey(c)}:${note.id}`, 3600)) {
      await c.db.query(`UPDATE notes SET view_count = view_count + 1 WHERE id = $1 AND status = 'published'`, [note.id]);
    }
    const expiresAt = c.now + c.cfg.viewTokenTtl;
    return json({
      url: `/api/pdf/${makeToken(c.cfg.appSecret, 'view', note.id, expiresAt)}`,
      expiresAt, expiresIn: c.cfg.viewTokenTtl, size: note.file_size, maxRangeBytes: c.cfg.maxRangeBytes,
    });
  });

  r.add('GET', '/api/pdf/:token', 'public', async (c) => {
    // Cheap checks first: a bad or expired link costs no database query.
    const subject = readToken(c.cfg.appSecret, 'view', c.params.token!, c.now);
    if (subject === 'expired') throw new HttpError(410, 'link_expired', 'পড়ার লিংকের মেয়াদ শেষ। পৃষ্ঠাটি আবার খুলুন।');
    if (!subject) throw notFound();
    await rateLimit(c, `stream:${ipKey(c)}`, 3000, 600);
    return serveRange(c, await loadFile(c, subject, false));
  });

  /** Administrator preview (any status except a half-finished upload). Same piece-by-piece answer, cookie instead of token. */
  r.add('POST', '/api/admin/notes/:id/viewer', 'admin', async (c) => {
    const note = await loadFile(c, c.params.id!, true);
    return json({ url: `/api/admin/notes/${note.id}/pdf`, expiresAt: null, expiresIn: null, size: note.file_size, maxRangeBytes: c.cfg.maxRangeBytes });
  });
  r.add('GET', '/api/admin/notes/:id/pdf', 'admin', async (c) => serveRange(c, await loadFile(c, c.params.id!, true)));
}
