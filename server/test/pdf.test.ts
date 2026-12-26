import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { loadConfig } from '../src/config.js';
import { makeToken } from '../src/services/pdf-delivery.js';
import { makePdf, noteMeta, setup, sha, uploadPdf, type Client, type Harness } from './harness.js';

let h: Harness;
let admin: Client;
let ids: { yearId: number; subjectId: number; chapterId: number };

before(async () => {
  h = await setup();
  admin = await h.admin('admin@example.com');
  ids = await h.seedTaxonomy();
});
after(async () => { await h.close(); });

const publish = async (id: string) => {
  assert.equal((await admin.post(`/api/admin/notes/${id}/approve`)).status, 200);
  assert.equal((await admin.post(`/api/admin/notes/${id}/publish`)).status, 200);
};
const upload = async (seed: string, size = 4000) => {
  const pdf = makePdf(seed, size);
  const r = await uploadPdf(admin, ids, pdf, `নোট ${seed}`);
  assert.equal(r.done?.status, 200, JSON.stringify(r.stage.json) + (r.done ? await r.done.text : ''));
  return { id: r.id!, pdf };
};
const key = (id: string) => [...h.s3.objects.keys()].filter((k) => k.startsWith(`notes/${id}/`));
const viewer = (c: Client, id: string) => c.post(`/api/notes/${id}/viewer`);
const range = (c: Client, url: string, value: string, headers: Record<string, string> = {}) => c.get(url, { headers: { range: value, ...headers } });

/** Reads a whole PDF the way the site's own viewer does: piece after piece through the reading link. */
async function readAll(c: Client, id: string): Promise<Buffer> {
  const v = await viewer(c, id);
  assert.equal(v.status, 200, v.text);
  const parts: Buffer[] = [];
  for (let pos = 0; pos < v.json.size; ) {
    const r = await range(c, v.json.url, `bytes=${pos}-${pos + v.json.maxRangeBytes - 1}`);
    assert.equal(r.status, 206, r.text);
    parts.push(r.bytes);
    pos += r.bytes.length;
  }
  return Buffer.concat(parts);
}

describe('upload', () => {
  test('6. PDF upload works: stored privately, verified, and left Pending (never public automatically)', async () => {
    const { id, pdf } = await upload('first');
    const row = (await h.sql('SELECT status, file_size, checksum, storage_key, pending_key FROM notes WHERE id = $1', [id])).rows[0]!;
    assert.equal(row.status, 'pending');
    assert.equal(row.file_size, pdf.length);
    assert.equal(row.checksum, sha(pdf));
    assert.equal(row.pending_key, null);
    assert.deepEqual(h.s3.objects.get(row.storage_key)!.body, pdf);
    assert.equal(h.s3.objects.get(row.storage_key)!.contentType, 'application/pdf');
    // The bucket is private: the bare object URL (no signature) is refused.
    const bare = await fetch(`${h.s3.endpoint}/test-bucket/${row.storage_key}`);
    assert.equal(bare.status, 403);
    // Not listed, not searchable, not visible to the public.
    assert.equal((await h.client().get(`/api/notes/${id}`)).status, 404);
    assert.equal((await h.client().get('/api/search?q=first')).json.items.length, 0);
    assert.equal((await h.client().post(`/api/notes/${id}/viewer`)).status, 404, 'and cannot be opened in the viewer');
    const audit = (await admin.get('/api/admin/activity')).json.items.map((a: any) => a.action);
    assert.ok(audit.includes('note.upload'));
  });

  test('upload checks: metadata, size, PDF structure, checksum and duplicates', async () => {
    const pdf = makePdf('checks', 3000);
    const meta = { ...noteMeta(ids), fileName: 'x.pdf', fileSize: pdf.length, sha256: sha(pdf) };
    assert.equal((await admin.post('/api/admin/uploads', { ...meta, noteTitle: '' })).status, 422);
    assert.equal((await admin.post('/api/admin/uploads', { ...meta, fileName: 'x.docx' })).status, 422);
    assert.equal((await admin.post('/api/admin/uploads', { ...meta, sha256: 'zz' })).status, 422);
    assert.equal((await admin.post('/api/admin/uploads', { ...meta, chapterId: 99999 })).status, 422);
    const big = await admin.post('/api/admin/uploads', { ...meta, fileSize: h.cfg.maxPdfBytes + 1 });
    assert.equal(big.status, 413);

    // Not a PDF: right size and checksum, wrong content.
    const fake = Buffer.from('MZ' + 'a'.repeat(2998));
    const s = await admin.post('/api/admin/uploads', { ...meta, fileSize: fake.length, sha256: sha(fake) });
    await fetch(s.json.upload.url, { method: 'PUT', headers: s.json.upload.headers, body: new Uint8Array(fake) });
    const notPdf = await admin.post(`/api/admin/uploads/${s.json.id}/complete`);
    assert.equal(notPdf.status, 422);
    assert.equal(notPdf.json.error.code, 'not_pdf');
    assert.equal((await h.sql('SELECT COUNT(*)::int AS n FROM notes WHERE id = $1', [s.json.id])).rows[0]!.n, 0, 'the failed upload leaves no record');
    assert.equal(key(s.json.id).length, 0, 'and no object');

    // Truncated PDF (no %%EOF).
    const trunc = Buffer.from('%PDF-1.4\n' + 'a'.repeat(3000));
    const t = await admin.post('/api/admin/uploads', { ...meta, fileSize: trunc.length, sha256: sha(trunc) });
    await fetch(t.json.upload.url, { method: 'PUT', headers: t.json.upload.headers, body: new Uint8Array(trunc) });
    assert.equal((await admin.post(`/api/admin/uploads/${t.json.id}/complete`)).json.error.code, 'not_pdf');

    // Bytes differ from what was declared (same size, different content).
    const other = makePdf('different', pdf.length);
    const m = await admin.post('/api/admin/uploads', { ...meta });
    await fetch(m.json.upload.url, { method: 'PUT', headers: m.json.upload.headers, body: new Uint8Array(other) });
    assert.equal((await admin.post(`/api/admin/uploads/${m.json.id}/complete`)).json.error.code, 'checksum_mismatch');

    // Never uploaded at all.
    const n = await admin.post('/api/admin/uploads', { ...meta });
    assert.equal((await admin.post(`/api/admin/uploads/${n.json.id}/complete`)).status, 422);
    assert.equal((await admin.del(`/api/admin/uploads/${n.json.id}`)).status, 200);

    // Duplicate detection (by SHA-256), with an explicit override.
    const { pdf: dupPdf } = await upload('dup');
    const dup = await admin.post('/api/admin/uploads', { ...noteMeta(ids), fileName: 'd.pdf', fileSize: dupPdf.length, sha256: sha(dupPdf) });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'duplicate_file');
    assert.ok(dup.json.error.fields.duplicateOf);
    const forced = await admin.post('/api/admin/uploads', { ...noteMeta(ids), fileName: 'd.pdf', fileSize: dupPdf.length, sha256: sha(dupPdf), allowDuplicate: true });
    assert.equal(forced.status, 201);
  });

  test('a signed upload link only accepts what it was issued for', async () => {
    const pdf = makePdf('link', 3000);
    const s = await admin.post('/api/admin/uploads', { ...noteMeta(ids), fileName: 'x.pdf', fileSize: pdf.length, sha256: sha(pdf) });
    const wrongType = await fetch(s.json.upload.url, { method: 'PUT', headers: { 'content-type': 'text/html' }, body: new Uint8Array(pdf) });
    assert.equal(wrongType.status, 403, 'content-type is part of the signature');
    const ok = await fetch(s.json.upload.url, { method: 'PUT', headers: s.json.upload.headers, body: new Uint8Array(pdf) });
    assert.equal(ok.status, 200);
    h.clock.now += 11 * 60_000;
    const late = await fetch(s.json.upload.url, { method: 'PUT', headers: s.json.upload.headers, body: new Uint8Array(pdf) });
    assert.equal(late.status, 403);
    h.clock.now -= 11 * 60_000;
  });

  test('the server relays an upload when the browser cannot reach the bucket directly', async () => {
    const pdf = makePdf('relay', 5000);
    const s = await admin.post('/api/admin/uploads', { ...noteMeta(ids), fileName: 'x.pdf', fileSize: pdf.length, sha256: sha(pdf) });
    const wrongSize = await admin.call('PUT', s.json.proxyPath, { body: new Uint8Array(pdf.subarray(0, 100)), headers: { 'content-type': 'application/pdf', 'content-length': '100' } });
    assert.equal(wrongSize.status, 422);
    const relayed = await admin.call('PUT', s.json.proxyPath, { body: new Uint8Array(pdf), headers: { 'content-type': 'application/pdf', 'content-length': String(pdf.length) } });
    assert.equal(relayed.status, 200, relayed.text);
    assert.equal((await admin.post(`/api/admin/uploads/${s.json.id}/complete`)).status, 200);
    assert.equal((await h.visitor().call('PUT', s.json.proxyPath, { body: new Uint8Array(pdf), headers: { 'content-type': 'application/pdf' } })).status, 401, 'a visitor cannot use the relay');
  });
});

describe('relay limit', () => {
  test('the relay refuses files above the Vercel body limit unless the 20 MiB opt-in is set, and the browser is told the limit', async () => {
    const big = makePdf('big', 4_500_000);
    const s = await admin.post('/api/admin/uploads', { ...noteMeta(ids), fileName: 'big.pdf', fileSize: big.length, sha256: sha(big) });
    assert.equal(s.status, 201, s.text);
    assert.equal(s.json.relayMaxBytes, 4_400_000);
    const refused = await admin.call('PUT', s.json.proxyPath, { body: new Uint8Array(big), headers: { 'content-type': 'application/pdf', 'content-length': String(big.length) } });
    assert.equal(refused.status, 413);
    assert.equal(refused.json.error.code, 'too_large_for_relay');
    assert.equal((await admin.call('DELETE', `/api/admin/uploads/${s.json.id}`)).status, 200);
  });

  test('with VERCEL_SUPPORT_LARGE_REQUEST_BODY=1 the limit is about 19.5 MB; anything else keeps 4.4 MB', async () => {
    const base = {
      DATABASE_URL: 'postgresql://unused', SITE_URL: 'https://example.vercel.app', APP_SECRET: 'unit-test-secret-unit-test-secret-0123456789',
      TIGRIS_BUCKET: 'b', TIGRIS_ACCESS_KEY_ID: 'k', TIGRIS_SECRET_ACCESS_KEY: 's',
    };
    assert.equal(loadConfig({ ...base }).relayMaxBytes, 4_400_000);
    assert.equal(loadConfig({ ...base, VERCEL_SUPPORT_LARGE_REQUEST_BODY: '0' }).relayMaxBytes, 4_400_000);
    assert.equal(loadConfig({ ...base, VERCEL_SUPPORT_LARGE_REQUEST_BODY: '1' }).relayMaxBytes, 19_500_000);
  });
});

describe('public reading: pieces only, no download', () => {
  test('8. pending and approved PDFs are private: no reading link for visitors, and a forged link does not help', async () => {
    const { id } = await upload('hidden');
    const v = h.visitor();
    assert.equal((await viewer(v, id)).status, 404);
    assert.equal((await admin.post(`/api/admin/notes/${id}/approve`)).status, 200);
    assert.equal((await viewer(v, id)).status, 404, 'approved is not published');
    // Even a correctly signed link for the note is refused, because every piece is checked against the database again.
    const forged = makeToken(h.cfg.appSecret, 'view', id, Math.floor(h.clock.now / 1000) + 600);
    assert.equal((await range(v, `/api/pdf/${forged}`, 'bytes=0-99')).status, 404);
    // The administrator can preview it, a visitor cannot.
    const preview = await admin.post(`/api/admin/notes/${id}/viewer`);
    assert.equal(preview.status, 200);
    assert.equal(preview.json.url, `/api/admin/notes/${id}/pdf`);
    const piece = await range(admin, preview.json.url, 'bytes=0-8');
    assert.equal(piece.status, 206);
    assert.equal(piece.text, '%PDF-1.4\n'.slice(0, 9));
    assert.equal((await v.post(`/api/admin/notes/${id}/viewer`)).status, 401);
    assert.equal((await range(v, preview.json.url, 'bytes=0-8')).status, 401);
    assert.equal((await h.sql('SELECT view_count FROM notes WHERE id = $1', [id])).rows[0]!.view_count, 0, 'previews are not counted as readers');
  });

  test('9. a published PDF opens for anyone, without any account, and the answer never reveals the storage location', async () => {
    const { id, pdf } = await upload('visible');
    await publish(id);
    const pub = await h.client().get(`/api/notes/${id}`);
    assert.equal(pub.status, 200);
    assert.equal(pub.json.note.topic, 'টাইম-ইনডিপেন্ডেন্ট সমীকরণ');
    assert.ok(!('download_count' in pub.json.note) && !('storage_key' in pub.json.note));
    const v = await viewer(h.visitor(), id);
    assert.equal(v.status, 200);
    assert.match(v.json.url, /^\/api\/pdf\/[A-Za-z0-9_.-]+$/);
    assert.equal(v.json.expiresIn, 900);
    assert.equal(v.json.size, pdf.length);
    assert.equal(v.json.maxRangeBytes, 1024 * 1024);
    for (const text of [pub.text, v.text]) {
      assert.ok(!text.includes(h.s3.endpoint) && !text.includes('X-Amz') && !text.includes('notes/') && !text.includes('test-bucket') && !text.includes(h.cfg.tigris.secretAccessKey));
    }
    assert.deepEqual(await readAll(h.visitor(), id), pdf, 'reading piece by piece returns the exact file');
  });

  test('10. each answer is a Range answer: a request without Range is refused, bad ranges are refused, the size of a piece is capped, and the headers forbid saving', async () => {
    const small = await setup({ env: { PDF_MAX_RANGE_KB: '64' } });
    try {
      const a = await small.admin('range-admin@example.com');
      const t = await small.seedTaxonomy();
      const pdf = makePdf('big-ish', 200 * 1024);
      const up = await uploadPdf(a, t, pdf);
      await a.post(`/api/admin/notes/${up.id}/approve`);
      await a.post(`/api/admin/notes/${up.id}/publish`);
      const v = small.visitor();
      const info = await v.post(`/api/notes/${up.id}/viewer`);
      assert.equal(info.json.maxRangeBytes, 64 * 1024);
      const url = info.json.url as string;

      const none = await v.get(url);
      assert.equal(none.status, 416);
      assert.equal(none.json.error.code, 'range_required');
      assert.equal(none.headers.get('content-range'), `bytes */${pdf.length}`);
      assert.ok(none.bytes.length < 400, 'nothing of the file is sent');

      const first = await range(v, url, 'bytes=0-');
      assert.equal(first.status, 206);
      assert.equal(first.bytes.length, 64 * 1024, 'an open-ended range is cut to the cap');
      assert.equal(first.headers.get('content-range'), `bytes 0-${64 * 1024 - 1}/${pdf.length}`);
      assert.equal(first.headers.get('content-length'), String(64 * 1024));
      assert.deepEqual(first.bytes, pdf.subarray(0, 64 * 1024));
      const mid = await range(v, url, 'bytes=1000-1099');
      assert.deepEqual([mid.status, mid.bytes.length], [206, 100]);
      assert.deepEqual(mid.bytes, pdf.subarray(1000, 1100));
      const suffix = await range(v, url, 'bytes=-50');
      assert.deepEqual(suffix.bytes, pdf.subarray(pdf.length - 50), 'the end of the file (where PDF.js finds the index)');
      const huge = await range(v, url, `bytes=${pdf.length - 10}-${pdf.length * 5}`);
      assert.deepEqual(huge.bytes, pdf.subarray(pdf.length - 10), 'the end is clamped to the file');

      for (const bad of [`bytes=${pdf.length}-`, 'bytes=999999999-', 'bytes=10-5', 'bytes=-0']) {
        const r = await range(v, url, bad);
        assert.equal(r.status, 416, bad);
        assert.equal(r.json.error.code, 'range_not_satisfiable');
      }
      for (const odd of ['bytes=0-1,5-6', 'items=0-5', 'bytes=', 'bytes=a-b', '0-100']) assert.equal((await range(v, url, odd)).status, 416, odd);

      // Every piece, in order, rebuilds the file; no single answer ever exceeds the cap.
      let rebuilt = Buffer.alloc(0);
      while (rebuilt.length < pdf.length) {
        const r = await range(v, url, `bytes=${rebuilt.length}-`);
        assert.ok(r.bytes.length <= 64 * 1024);
        rebuilt = Buffer.concat([rebuilt, r.bytes]);
      }
      assert.equal(sha(rebuilt), sha(pdf));

      const h2 = first.headers;
      assert.equal(h2.get('content-type'), 'application/pdf');
      assert.equal(h2.get('accept-ranges'), 'bytes');
      assert.equal(h2.get('content-disposition'), 'inline', 'no file name that a browser could offer for saving');
      assert.match(h2.get('cache-control')!, /no-store/);
      assert.equal(h2.get('cross-origin-resource-policy'), 'same-origin');
      assert.match(h2.get('content-security-policy')!, /sandbox/);
      assert.equal(h2.get('x-content-type-options'), 'nosniff');
    } finally { await small.close(); }
  });

  test('11. opening the link directly (address bar, link, iframe, another site) is refused; the viewer\'s own fetch is not', async () => {
    const { id } = await upload('navigate');
    await publish(id);
    const v = h.visitor();
    const url = (await viewer(v, id)).json.url as string;
    const nav = [
      { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' },
      { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'embed', 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'object', 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-site' },
    ];
    for (const hd of nav) {
      const r = await range(v, url, 'bytes=0-99', hd);
      assert.equal(r.status, 403, JSON.stringify(hd));
      assert.equal(r.json.error.code, 'viewer_only');
    }
    const own = await range(v, url, 'bytes=0-99', { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' });
    assert.equal(own.status, 206);
  });

  test('12. links expire (410) and cannot be forged, altered or used for another note or purpose', async () => {
    const a = await upload('expiring');
    const b = await upload('other-note');
    await publish(a.id);
    await publish(b.id);
    const v = h.visitor();
    const url = (await viewer(v, a.id)).json.url as string;
    assert.equal((await range(v, url, 'bytes=0-9')).status, 206);
    h.clock.now += 899_000;
    assert.equal((await range(v, url, 'bytes=0-9')).status, 206, 'valid until the end of its 15 minutes');
    h.clock.now += 2_000;
    const late = await range(v, url, 'bytes=0-9');
    assert.equal(late.status, 410);
    assert.equal(late.json.error.code, 'link_expired');
    h.clock.now -= 901_000;

    const [subject, exp, sig] = url.split('/').pop()!.split('.') as [string, string, string];
    const noteB = Buffer.from(b.id).toString('base64url');
    const bad = [
      `${noteB}.${exp}.${sig}`, // signature of note A on note B
      `${subject}.${Number(exp) + 3600}.${sig}`, // extended expiry
      `${subject}.${exp}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`, // altered signature
      `${subject}.${exp}`, 'x', 'a.b.c', '', makeToken(h.cfg.appSecret, 'reportimg', a.id, Number(exp)), // a screenshot-upload token is not a reading link
      makeToken('a-different-secret-a-different-secret-1234', 'view', a.id, Number(exp)),
    ];
    for (const t of bad) {
      const r = await range(v, `/api/pdf/${encodeURIComponent(t)}`, 'bytes=0-9');
      assert.ok([404, 410].includes(r.status) && r.status !== 206, `${t.slice(0, 30)} -> ${r.status}`);
    }
    assert.equal((await v.get(`/api/pdf/${subject}.${exp}.${sig}`, { headers: { range: 'bytes=0-9' } })).status, 206, 'the genuine link still works');
  });

  test('13. unpublishing stops reading at once, even with a link that has not expired; republishing opens it again', async () => {
    const { id } = await upload('unpub');
    await publish(id);
    const v = h.visitor();
    const url = (await viewer(v, id)).json.url as string;
    assert.equal((await range(v, url, 'bytes=0-9')).status, 206);
    assert.equal((await admin.post(`/api/admin/notes/${id}/unpublish`)).status, 200);
    assert.equal((await range(v, url, 'bytes=0-9')).status, 404, 'the very next piece is refused');
    assert.equal((await viewer(v, id)).status, 404);
    assert.equal((await h.client().get(`/api/notes/${id}`)).status, 404);
    assert.equal((await admin.post(`/api/admin/notes/${id}/publish`)).status, 200);
    assert.equal((await range(v, url, 'bytes=0-9')).status, 206);
  });

  test('14. removed, rejected and deleted PDFs are never served', async () => {
    const { id } = await upload('removed');
    await publish(id);
    const v = h.visitor();
    const url = (await viewer(v, id)).json.url as string;
    assert.equal((await admin.post(`/api/admin/notes/${id}/remove`)).status, 200);
    assert.equal((await viewer(v, id)).status, 404);
    assert.equal((await range(v, url, 'bytes=0-9')).status, 404);
    const { id: id2 } = await upload('rejected');
    assert.equal((await admin.post(`/api/admin/notes/${id2}/reject`, {})).status, 422, 'a reason is required');
    assert.equal((await admin.post(`/api/admin/notes/${id2}/reject`, { reason: 'মান ভালো নয়' })).status, 200);
    assert.equal((await viewer(v, id2)).status, 404);
    assert.equal((await admin.post(`/api/admin/notes/${id2}/publish`)).status, 409, 'rejected cannot jump to published');
    assert.equal((await admin.post(`/api/admin/notes/${id2}/restore`)).status, 200);

    const { id: id3 } = await upload('deleteme');
    await publish(id3);
    const url3 = (await viewer(v, id3)).json.url as string;
    assert.equal((await admin.del(`/api/admin/notes/${id3}`)).status, 409, 'published notes must be unpublished first');
    await admin.post(`/api/admin/notes/${id3}/unpublish`);
    assert.equal((await admin.del(`/api/admin/notes/${id3}`)).status, 200);
    assert.equal(key(id3).length, 0, 'the object is deleted from storage');
    assert.equal((await range(v, url3, 'bytes=0-9')).status, 404);
  });

  test('15. there is no download route, no download counter, no storage link, and the bucket itself is private', async () => {
    const { id } = await upload('nodownload');
    await publish(id);
    const v = h.visitor();
    for (const p of [`/api/notes/${id}/file`, `/api/notes/${id}/file-url`, `/api/notes/${id}/file-url?purpose=download`, `/api/notes/${id}/download`, `/api/notes/${id}/stream`,
      `/api/notes/${id}/stream?purpose=download`, `/api/notes/${id}/pdf`, `/api/download/${id}`, `/api/files/${id}`, `/files/${id}.pdf`, `/api/pdf/${id}`, `/api/notes/${id}?download=1`]) {
      const r = await v.get(p, { headers: { range: 'bytes=0-99' } });
      assert.ok(r.status === 404 || (p.startsWith(`/api/notes/${id}?`) && r.status === 200 && r.headers.get('content-type')?.includes('json')), `${p} -> ${r.status}`);
      assert.notEqual(r.headers.get('content-type'), 'application/pdf', p);
    }
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.ok([404, 403].includes((await v.call(m, `/api/notes/${id}/download`, { json: {} })).status), m);
    assert.equal(typeof (h.deps.storage as any).presignGet, 'undefined', 'the storage layer cannot even create a read link');
    const key0 = key(id)[0]!;
    assert.equal((await fetch(`${h.s3.endpoint}/test-bucket/${key0}`)).status, 403, 'an unsigned request to the bucket is refused');
    assert.equal((await fetch(`${h.s3.endpoint}/test-bucket/${key0}?response-content-disposition=attachment`)).status, 403);
    const cols = (await h.sql(`SELECT column_name FROM information_schema.columns WHERE table_name = 'notes'`)).rows.map((r) => r.column_name);
    assert.ok(!cols.some((c) => /download/.test(c)), 'no download counter column');
    for (const path of ['/api/notes/' + id, '/api/subjects/' + ids.subjectId, '/api/chapters/' + ids.chapterId, '/api/search?q=nodownload', '/api/popular', '/api/config']) {
      const r = await v.get(path);
      assert.ok(!/download_count|storage_key|X-Amz|presign|tigris/i.test(r.text), path);
    }
  });

  test('16. one view is counted per visitor per note per hour', async () => {
    const { id } = await upload('counted');
    await publish(id);
    const v = h.visitor('192.0.2.140');
    for (let i = 0; i < 3; i++) await viewer(v, id);
    assert.equal((await h.sql('SELECT view_count FROM notes WHERE id = $1', [id])).rows[0]!.view_count, 1);
    await viewer(h.visitor('192.0.2.141'), id);
    assert.equal((await h.sql('SELECT view_count FROM notes WHERE id = $1', [id])).rows[0]!.view_count, 2);
    h.clock.now += 3601_000;
    try { await viewer(v, id); } finally { h.clock.now -= 3601_000; }
    assert.equal((await h.sql('SELECT view_count FROM notes WHERE id = $1', [id])).rows[0]!.view_count, 3);
  });

  test('17. viewing endpoints are rate limited per address', async () => {
    const { id } = await upload('limited');
    await publish(id);
    const v = h.visitor('192.0.2.142');
    let last = 0;
    let n = 0;
    for (; n < 305; n++) { last = (await viewer(v, id)).status; if (last === 429) break; }
    assert.equal(last, 429);
    assert.equal(n, 300, 'the 301st reading link in an hour is refused');
    const w = h.visitor('192.0.2.143');
    const url = (await viewer(w, id)).json.url as string;
    let lastPiece = 0;
    let pieces = 0;
    for (; pieces < 3005; pieces++) { lastPiece = (await w.get(url)).status; if (lastPiece === 429) break; }
    assert.equal(lastPiece, 429);
    assert.equal(pieces, 3000, 'the 3001st piece in ten minutes is refused');
    assert.ok(Number((await w.get(url)).headers.get('retry-after')) > 0);
    assert.equal((await range(h.visitor('192.0.2.144'), (await viewer(h.visitor('192.0.2.144'), id)).json.url, 'bytes=0-9')).status, 206, 'other visitors are not affected');
  });
});

describe('replacement', () => {
  test('7. replacing a published PDF keeps the old one live until the new one is verified, then swaps', async () => {
    const { id, pdf: v1 } = await upload('v1');
    await publish(id);
    const oldKey = key(id)[0]!;
    const v2 = makePdf('v2', 6000);
    const r = await admin.post(`/api/admin/notes/${id}/replace`, { fileName: 'v2.pdf', fileSize: v2.length, sha256: sha(v2) });
    assert.equal(r.status, 200, r.text);
    // While the new file is only staged, readers still get the OLD, approved file.
    let cur = await readAll(h.visitor(), id);
    assert.deepEqual(cur, v1);
    await fetch(r.json.upload.url, { method: 'PUT', headers: r.json.upload.headers, body: new Uint8Array(v2) });
    cur = await readAll(h.visitor(), id);
    assert.deepEqual(cur, v1, 'uploaded but not yet verified: still the old file');
    assert.equal((await admin.post(`/api/admin/uploads/${id}/complete`)).status, 200);
    cur = await readAll(h.visitor(), id);
    assert.deepEqual(cur, v2);
    assert.equal(h.s3.objects.has(oldKey), false, 'the superseded object is deleted after the swap');
    assert.equal(key(id).length, 1);
    const row = (await h.sql('SELECT status, file_size, checksum FROM notes WHERE id = $1', [id])).rows[0]!;
    assert.deepEqual([row.status, row.file_size, row.checksum], ['published', v2.length, sha(v2)]);
    assert.ok((await admin.get('/api/admin/activity')).json.items.some((a: any) => a.action === 'note.replace'));
  });

  test('a failed replacement never costs the previous approved PDF', async () => {
    const { id, pdf: v1 } = await upload('keep');
    await publish(id);
    const bad = Buffer.from('%PDF-1.4\nnot finished ' + 'z'.repeat(3000));
    const r = await admin.post(`/api/admin/notes/${id}/replace`, { fileName: 'b.pdf', fileSize: bad.length, sha256: sha(bad) });
    await fetch(r.json.upload.url, { method: 'PUT', headers: r.json.upload.headers, body: new Uint8Array(bad) });
    assert.equal((await admin.post(`/api/admin/uploads/${id}/complete`)).status, 422);
    const cur = await readAll(h.visitor(), id);
    assert.deepEqual(cur, v1);
    assert.equal(key(id).length, 1);
    // Abandoning a staged replacement also leaves the live file alone.
    const v3 = makePdf('v3', 2500);
    const r3 = await admin.post(`/api/admin/notes/${id}/replace`, { fileName: 'c.pdf', fileSize: v3.length, sha256: sha(v3) });
    await fetch(r3.json.upload.url, { method: 'PUT', headers: r3.json.upload.headers, body: new Uint8Array(v3) });
    assert.equal((await admin.del(`/api/admin/uploads/${id}`)).status, 200);
    assert.equal(key(id).length, 1);
    assert.equal((await admin.post(`/api/admin/uploads/${id}/complete`)).status, 409);
    assert.equal((await h.visitor().post(`/api/admin/notes/${id}/replace`, {})).status, 401);
  });

  test('metadata edits keep search in step, and abandoned uploads are cleaned up on the next admin visit', async () => {
    const { id } = await upload('searchable');
    await publish(id);
    assert.equal((await h.client().get('/api/search?q=' + encodeURIComponent('কোয়ান্টাম'))).json.items.some((n: any) => n.id === id), true);
    const meta = noteMeta(ids, 'সম্পূর্ণ নতুন শিরোনাম');
    assert.equal((await admin.patch(`/api/admin/notes/${id}`, meta)).status, 200);
    assert.equal((await h.client().get('/api/search?q=' + encodeURIComponent('নতুন শিরোনাম'))).json.items[0].id, id);
    assert.equal((await admin.patch(`/api/admin/notes/${id}`, { ...meta, chapterId: 99999 })).status, 422);

    const pdf = makePdf('abandoned', 2000);
    const s = await admin.post('/api/admin/uploads', { ...noteMeta(ids), fileName: 'a.pdf', fileSize: pdf.length, sha256: sha(pdf) });
    await fetch(s.json.upload.url, { method: 'PUT', headers: s.json.upload.headers, body: new Uint8Array(pdf) });
    assert.equal(key(s.json.id).length, 1);
    h.clock.now += 3 * 3600_000;
    await admin.get('/api/admin/overview');
    assert.equal(key(s.json.id).length, 0);
    assert.equal((await h.sql('SELECT COUNT(*)::int AS n FROM notes WHERE id = $1', [s.json.id])).rows[0]!.n, 0);
    h.clock.now -= 3 * 3600_000;
  });
});

