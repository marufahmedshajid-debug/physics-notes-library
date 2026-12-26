import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { normalizeText } from '../src/services/search.js';
import { thresholdWarning } from '../src/routes/status.js';
import { cleanupExpired } from '../src/services/files.js';
import { CAPTCHA, makePdf, noteMeta, setup, sha, uploadPdf, type Client, type Harness } from './harness.js';

let h: Harness;
let admin: Client;
let ids: { yearId: number; subjectId: number; chapterId: number };
let noteId: string;

/** Minimal byte strings that carry the real signature and end marker of each image format. */
const filler = (n: number) => Buffer.alloc(n, 7);
const png = (extra = 24) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), filler(extra), Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])]);
const jpeg = (extra = 40) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), filler(extra), Buffer.from([0xff, 0xd9])]);
const webp = (extra = 32) => { const b = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), filler(extra)]); b.writeUInt32LE(b.length - 8, 4); return b; };
const gif = () => Buffer.concat([Buffer.from('GIF89a'), filler(40), Buffer.from([0x3b])]);

const putImage = (c: Client, upload: { path: string; token: string }, body: Buffer, type: string, token = upload.token) =>
  c.call('PUT', upload.path, { body: new Uint8Array(body), headers: { 'content-type': type, 'x-upload-token': token } });

before(async () => {
  h = await setup();
  admin = await h.admin('admin@example.com');
  ids = await h.seedTaxonomy();
  noteId = (await uploadPdf(admin, ids, makePdf('community', 3000))).id!;
  await admin.post(`/api/admin/notes/${noteId}/approve`);
  await admin.post(`/api/admin/notes/${noteId}/publish`);
});
after(async () => { await h.close(); });

const report = (c: Client, body: Record<string, unknown>, id = noteId) => c.post(`/api/notes/${id}/reports`, { captchaToken: CAPTCHA, ...body });

describe('Report a Mistake (public, no account)', () => {
  test('1. anyone can report: needs text of at least 10 characters or a screenshot, a published note, and the spam check', async () => {
    const body = { description: 'দ্বিতীয় পৃষ্ঠায় সমীকরণ ৩-এ চিহ্ন ভুল আছে।' };
    const v = h.visitor();
    assert.equal((await report(v, { description: 'ছোট' })).status, 422);
    assert.equal((await report(v, {})).status, 422, 'neither text nor screenshot');
    assert.equal((await v.post(`/api/notes/${noteId}/reports`, body)).status, 400, 'no CAPTCHA token');
    assert.equal((await v.post(`/api/notes/${noteId}/reports`, { ...body, captchaToken: 'bad' })).status, 400, 'bad CAPTCHA token');
    const hidden = (await uploadPdf(admin, ids, makePdf('unpublished-report', 3000))).id!;
    assert.equal((await report(v, body, hidden)).status, 404, 'a note that is not published');
    assert.equal((await report(v, body, 'nope')).status, 404);
    assert.equal((await report(v, { ...body, extra: 1 })).status, 422, 'unknown fields are refused');
    assert.equal((await report(v, { description: 'একটি লিংক http://a.example এবং আরেকটি http://b.example' })).status, 422, 'more than one link');
    assert.equal((await report(v, { description: 'অ'.repeat(30) })).status, 422, 'a long run of one character');

    const ok = await report(v, body);
    assert.equal(ok.status, 201, ok.text);
    assert.equal(h.captchaCalls.at(-1)!.token, CAPTCHA, 'the token was verified with Cloudflare on the server');
    assert.equal((await report(v, body)).status, 409, 'the same text twice');
    assert.ok(!('upload' in ok.json), 'a text-only report has no upload step');
    const cols = (await h.sql(`SELECT column_name FROM information_schema.columns WHERE table_name = 'mistake_reports'`)).rows.map((r) => r.column_name);
    assert.ok(!cols.some((c) => /(^|_)(user|email|name|ip|address)(_|$)/.test(c)), `no reporter identity is stored: ${cols.join()}`);
  });

  test('2. the hidden "website" field is a bot trap: a fake success, nothing stored', async () => {
    const before = (await h.sql('SELECT COUNT(*)::int AS n FROM mistake_reports')).rows[0]!.n;
    const r = await report(h.visitor(), { description: 'এটি একটি স্প্যাম বার্তা যা সংরক্ষণ হবে না', website: 'http://spam.example' });
    assert.equal(r.status, 201);
    assert.equal((await h.sql('SELECT COUNT(*)::int AS n FROM mistake_reports')).rows[0]!.n, before);
  });

  test('3. the administrator can review, resolve, reject and delete reports; no visitor can', async () => {
    const list = await admin.get('/api/admin/reports');
    assert.equal(list.status, 200);
    const rep = list.json.items[0];
    assert.ok(rep.description && rep.note_id === noteId && !('reporter_email' in rep) && !('user_id' in rep));
    assert.equal((await h.visitor().get('/api/admin/reports')).status, 401);
    assert.equal((await admin.patch(`/api/admin/reports/${rep.id}`, { status: 'reviewing' })).status, 200);
    assert.equal((await admin.patch(`/api/admin/reports/${rep.id}`, { status: 'resolved' })).status, 200);
    assert.equal((await admin.patch(`/api/admin/reports/${rep.id}`, { status: 'bogus' })).status, 422);
    assert.equal((await admin.get('/api/admin/reports?status=resolved')).json.items.length, 1);
    assert.equal((await admin.get('/api/admin/reports?status=open')).json.items.length, 0);
    assert.equal((await admin.del(`/api/admin/reports/${rep.id}`)).status, 200);
    assert.equal((await admin.patch(`/api/admin/reports/${rep.id}`, { status: 'open' })).status, 404);
  });

  test('4. reports are rate limited per visitor address', async () => {
    const spammer = h.visitor('192.0.2.77');
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await report(spammer, { description: `সমস্যা নম্বর ${i} — বিস্তারিত বিবরণ` })).status);
    assert.equal(codes.filter((c) => c === 201).length, 10);
    assert.equal(codes.at(-1), 429);
    assert.equal((await report(h.visitor('192.0.2.78'), { description: 'অন্য ঠিকানা থেকে সমস্যার বিবরণ' })).status, 201, 'another address is not affected');
  });
});

describe('screenshots on mistake reports', () => {
  let rid: string;
  let upload: { path: string; token: string; maxBytes: number };
  const v = () => h.visitor('192.0.2.150');

  test('5. a report with a screenshot is two steps; the picture lands in the private bucket and only the administrator can see it', async () => {
    const r = await report(v(), { description: 'এই পৃষ্ঠার চিত্রটি ভুল', imageType: 'image/png' });
    assert.equal(r.status, 201, r.text);
    rid = r.json.id;
    upload = r.json.upload;
    assert.equal(upload.path, `/api/reports/${rid}/image`);
    assert.ok(upload.token && upload.maxBytes === 2048 * 1024);

    const shot = png();
    const put = await putImage(v(), upload, shot, 'image/png');
    assert.equal(put.status, 200, put.text);
    const row = (await h.sql('SELECT image_key, image_type, image_size FROM mistake_reports WHERE id = $1', [rid])).rows[0]!;
    assert.match(row.image_key, new RegExp(`^reports/${rid}/[A-Za-z0-9_-]+\\.png$`));
    assert.equal(row.image_type, 'image/png');
    assert.equal(Number(row.image_size), shot.length);
    assert.ok(h.s3.objects.has(row.image_key), 'stored in the bucket');
    assert.equal((await v().get(`/api/admin/reports/${rid}/image`)).status, 401, 'a visitor cannot read it');
    const seen = await admin.get(`/api/admin/reports/${rid}/image`);
    assert.equal(seen.status, 200);
    assert.equal(seen.headers.get('content-type'), 'image/png');
    assert.equal(seen.headers.get('x-content-type-options'), 'nosniff');
    assert.match(seen.headers.get('cache-control')!, /no-store/);
    assert.match(seen.headers.get('content-security-policy')!, /sandbox/);
    assert.ok(!(await admin.get('/api/admin/reports')).text.includes(row.image_key), 'the storage key is not sent to the browser');
    assert.equal((await admin.get('/api/admin/reports')).json.items.find((i: any) => i.id === rid).has_image, true);
  });

  test('6. one picture per report; wrong, expired or someone else\'s token is refused', async () => {
    assert.equal((await putImage(v(), upload, png(), 'image/png')).status, 409, 'a second picture');
    const other = await report(v(), { description: 'আরেকটি রিপোর্ট ছবি সহ', imageType: 'image/png' });
    assert.equal((await putImage(v(), { path: other.json.upload.path, token: '' }, png(), 'image/png', 'garbage')).status, 403, 'garbage token');
    assert.equal((await putImage(v(), other.json.upload, png(), 'image/png', upload.token)).status, 403, 'token of another report');
    assert.equal((await putImage(v(), other.json.upload, png(), 'image/png', '')).status, 403, 'no token');
    h.clock.now += 11 * 60_000;
    try { assert.equal((await putImage(v(), other.json.upload, png(), 'image/png')).status, 403, 'expired after 10 minutes'); } finally { h.clock.now -= 11 * 60_000; }
    assert.equal((await putImage(v(), other.json.upload, png(), 'image/png')).status, 200, 'and fine again inside the window');
  });

  test('7. only real PNG, JPEG and WebP files are accepted (GIF, SVG, HTML, type mismatches and truncated files are not)', async () => {
    let k = 0;
    const fresh = () => h.visitor(`198.18.0.${++k}`); // each attempt from its own address, so the per-address daily limit does not interfere
    const attempt = async (body: Buffer, type: string) => {
      const vis = fresh();
      const r = await report(vis, { description: 'ছবির ধরন পরীক্ষা ' + k, imageType: 'image/png' });
      assert.equal(r.status, 201, r.text);
      return putImage(vis, r.json.upload, body, type);
    };
    const tries: [string, Buffer, string][] = [
      ['gif', gif(), 'image/gif'], ['gif claiming png', gif(), 'image/png'], ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/svg+xml'],
      ['html as png', Buffer.from('<html><script>alert(1)</script></html>' + ' '.repeat(40)), 'image/png'], ['jpeg declared as png', jpeg(), 'image/png'],
      ['png declared as jpeg', png(), 'image/jpeg'], ['truncated png', png().subarray(0, 30), 'image/png'], ['empty', Buffer.alloc(0), 'image/png'],
      ['webp with wrong size', Buffer.concat([webp(), Buffer.from([1, 2, 3])]), 'image/webp'], ['pdf', makePdf('x', 100), 'application/pdf'],
    ];
    for (const [name, body, type] of tries) {
      const res = await attempt(body, type);
      assert.ok([415, 422].includes(res.status), `${name} -> ${res.status}`);
    }
    for (const [body, type] of [[jpeg(), 'image/jpeg'], [webp(), 'image/webp'], [png(), 'image/png']] as const) {
      assert.equal((await attempt(body, type)).status, 200, type);
    }
  });

  test('8. a picture over the size limit is refused while it is read; a report that announces a picture but never sends it stays hidden and is cleaned up', async () => {
    const small = await setup({ env: { REPORT_IMAGE_MAX_KB: '100' } });
    try {
      const a = await small.admin('size-admin@example.com');
      const t = await small.seedTaxonomy();
      const id = (await uploadPdf(a, t, makePdf('size', 3000))).id!;
      await a.post(`/api/admin/notes/${id}/approve`);
      await a.post(`/api/admin/notes/${id}/publish`);
      const r = await report(small.visitor('192.0.2.160'), { imageType: 'image/png' }, id);
      assert.equal(r.status, 201);
      assert.equal(r.json.upload.maxBytes, 100 * 1024);
      assert.equal((await putImage(small.visitor('192.0.2.160'), r.json.upload, png(101 * 1024), 'image/png')).status, 413);
      assert.equal((await putImage(small.visitor('192.0.2.160'), r.json.upload, png(99 * 1024), 'image/png')).status, 200, 'just under the limit');

      const ghost = await report(small.visitor('192.0.2.161'), { imageType: 'image/png' }, id);
      assert.equal(ghost.status, 201);
      assert.equal((await a.get('/api/admin/reports')).json.items.some((i: any) => i.id === ghost.json.id), false, 'an empty report is not listed');
      small.clock.now += 2 * 3600_000;
      await cleanupExpired({ db: small.db, now: Math.floor(small.clock.now / 1000), cfg: small.cfg, deps: small.deps } as any);
      assert.equal((await small.sql('SELECT COUNT(*)::int AS n FROM mistake_reports WHERE id = $1', [ghost.json.id])).rows[0]!.n, 0);
      assert.equal((await small.sql('SELECT COUNT(*)::int AS n FROM mistake_reports WHERE id = $1', [r.json.id])).rows[0]!.n, 1, 'a report with its picture stays');
    } finally { await small.close(); }
  });

  test('9. there is a daily ceiling on screenshots for the whole site, and a per-address one', async () => {
    const cap = await setup({ env: { REPORT_IMAGES_PER_DAY: '2' } });
    try {
      const a = await cap.admin('cap-admin@example.com');
      const t = await cap.seedTaxonomy();
      const id = (await uploadPdf(a, t, makePdf('cap', 3000))).id!;
      await a.post(`/api/admin/notes/${id}/approve`);
      await a.post(`/api/admin/notes/${id}/publish`);
      const codes: number[] = [];
      for (let i = 0; i < 3; i++) {
        const vis = cap.visitor(`192.0.2.${170 + i}`);
        const r = await report(vis, { description: `ছবি সীমা পরীক্ষা ${i} — বিবরণ`, imageType: 'image/png' }, id);
        codes.push((await putImage(vis, r.json.upload, png(), 'image/png')).status);
      }
      assert.deepEqual(codes, [200, 200, 429]);
    } finally { await cap.close(); }
    const same = h.visitor('192.0.2.190');
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await report(same, { description: `একই ঠিকানা ছবি ${i} — বিবরণ`, imageType: 'image/png' })).status);
    assert.deepEqual(codes, [201, 201, 201, 201, 201, 429], 'five screenshots a day per address');
  });

  test('10. deleting a report removes its picture from the bucket', async () => {
    const key = (await h.sql('SELECT image_key FROM mistake_reports WHERE id = $1', [rid])).rows[0]!.image_key as string;
    assert.ok(h.s3.objects.has(key));
    assert.equal((await admin.del(`/api/admin/reports/${rid}`)).status, 200);
    assert.ok(!h.s3.objects.has(key));
    assert.equal((await admin.get(`/api/admin/reports/${rid}/image`)).status, 404);
  });
});

describe('note requests, votes and suggestions (anonymous)', () => {
  let requestId: string;
  const request = (c: Client, body: Record<string, unknown>) => c.post('/api/requests', { captchaToken: CAPTCHA, ...body });
  const vote = (c: Client, id: string, withCaptcha = true) => c.put(`/api/requests/${id}/vote`, withCaptcha ? { captchaToken: CAPTCHA } : undefined);

  test('11. a note request needs no account but needs year, subject, chapter and the spam check; it is publicly visible', async () => {
    const body = { type: 'note', academicYearId: 2, subject: 'কোয়ান্টাম মেকানিক্স', chapter: 'পার্টিকল ইন এ বক্স', topic: 'অসীম কূপ', description: 'এই অধ্যায়ের নোট দরকার।' };
    const v = h.visitor('192.0.2.30');
    assert.equal((await v.post('/api/requests', body)).status, 400, 'no CAPTCHA token');
    for (const missing of ['subject', 'chapter', 'academicYearId', 'topic', 'description']) assert.equal((await request(v, { ...body, [missing]: undefined })).status, 422, missing);
    assert.equal((await request(v, { ...body, academicYearId: 99 })).status, 422);
    assert.equal((await request(v, { ...body, type: 'weird' })).status, 422);
    assert.equal((await request(v, { ...body, userId: 'x' })).status, 422);
    const r = await request(v, body);
    assert.equal(r.status, 201, r.text);
    requestId = r.json.id;
    assert.equal((await request(v, body)).status, 409, 'the same request twice');
    const anon = await h.client().get('/api/requests');
    assert.equal(anon.status, 200, 'requests are public');
    const item = anon.json.items.find((i: any) => i.id === requestId);
    assert.equal(item.topic, 'অসীম কূপ');
    assert.equal(item.chapter, 'পার্টিকল ইন এ বক্স');
    assert.equal(item.vote_count, 0);
    assert.equal(item.voted, false);
    assert.ok(!('user_id' in item) && !('voter_hash' in item), 'nothing identifies a person');
  });

  test('12. voting: the first vote needs the spam check and sets an anonymous device cookie; repeats never add a second vote', async () => {
    assert.equal((await vote(h.visitor(), 'missing')).status, 404);
    const bob = h.visitor('192.0.2.31');
    assert.equal((await vote(bob, requestId, false)).status, 400, 'no CAPTCHA on the first vote');
    const v = await vote(bob, requestId);
    assert.equal(v.status, 200, v.text);
    assert.deepEqual(v.json, { voted: true, voteCount: 1 });
    const sc = v.headers.get('set-cookie')!;
    assert.match(sc, /^pn_dev=/);
    assert.match(sc, /HttpOnly/i);
    assert.match(sc, /SameSite=Lax/i);
    assert.equal((await vote(bob, requestId, false)).json.voteCount, 1, 'same browser again: no CAPTCHA, no second vote');
    assert.equal((await vote(bob, requestId)).json.voteCount, 1);
    assert.equal((await bob.get('/api/requests')).json.items.find((i: any) => i.id === requestId).voted, true);
    assert.equal((await h.client().get('/api/requests')).json.items.find((i: any) => i.id === requestId).voted, false, 'another browser sees no vote');
    const alice = h.visitor('192.0.2.32');
    assert.equal((await vote(alice, requestId)).json.voteCount, 2, 'a different browser counts');
  });

  test('13. only a keyed hash of the device id is stored (no IP address, no cookie value); a forged cookie is not accepted', async () => {
    const rows = (await h.sql<{ voter_hash: string }>('SELECT voter_hash FROM note_request_votes WHERE request_id = $1', [requestId])).rows;
    assert.equal(rows.length, 2);
    const bobCookie = [...(await (async () => { const c = h.visitor('192.0.2.33'); await vote(c, requestId); return c.cookies; })())][0]!;
    for (const r of rows) assert.match(r.voter_hash, /^[0-9a-f]{40}$/);
    const raw = JSON.stringify((await h.sql('SELECT * FROM note_request_votes')).rows);
    assert.ok(!raw.includes(bobCookie[1].split('.')[0]!), 'the raw device id is not in the table');
    assert.ok(!/192\.0\.2\./.test(raw), 'no IP address in the table');
    const cols = (await h.sql(`SELECT column_name FROM information_schema.columns WHERE table_name = 'note_request_votes'`)).rows.map((r) => r.column_name).sort();
    assert.deepEqual(cols, ['created_at', 'request_id', 'voter_hash']);
    // A made-up cookie does not skip the spam check, and a tampered signature is not trusted.
    const forged = h.visitor('192.0.2.34');
    forged.cookies.set('pn_dev', 'AAAAAAAAAAAAAAAAAAAAAA.' + '0'.repeat(24));
    assert.equal((await vote(forged, requestId, false)).status, 400);
    const tampered = h.visitor('192.0.2.35');
    await vote(tampered, requestId);
    const good = tampered.cookies.get('pn_dev')!;
    tampered.cookies.set('pn_dev', good.slice(0, -1) + (good.endsWith('0') ? '1' : '0'));
    assert.equal((await vote(tampered, requestId, false)).status, 400);
  });

  test('14. the database refuses a duplicate vote, and six simultaneous votes from one browser count once', async () => {
    const before = (await h.sql('SELECT COUNT(*)::int AS n FROM note_request_votes WHERE request_id = $1', [requestId])).rows[0]!.n;
    await assert.rejects(h.sql('INSERT INTO note_request_votes (request_id, voter_hash) SELECT request_id, voter_hash FROM note_request_votes WHERE request_id = $1 LIMIT 1', [requestId]), (e: any) => e.code === '23505');
    const dave = h.visitor('192.0.2.36');
    assert.equal((await vote(dave, requestId)).status, 200);
    const results = await Promise.all(Array.from({ length: 6 }, () => vote(dave, requestId, false)));
    assert.ok(results.every((r) => r.status === 200));
    const after = (await h.sql('SELECT COUNT(*)::int AS n FROM note_request_votes WHERE request_id = $1', [requestId])).rows[0]!.n;
    assert.equal(after, before + 1);
    assert.equal((await h.sql('SELECT vote_count FROM note_requests WHERE id = $1', [requestId])).rows[0]!.vote_count, after);
    assert.equal((await dave.del(`/api/requests/${requestId}/vote`)).json.voteCount, after - 1, 'withdrawing works');
    assert.equal((await dave.del(`/api/requests/${requestId}/vote`)).json.voteCount, after - 1, 'and never goes below the real number');
    assert.equal((await h.visitor().del(`/api/requests/${requestId}/vote`)).status, 200, 'a browser that never voted can withdraw nothing');
  });

  test('15. voting is rate limited per address', async () => {
    const spam = h.visitor('192.0.2.37');
    await vote(spam, requestId);
    let last = 0;
    for (let i = 0; i < 125; i++) last = (await vote(spam, requestId, false)).status;
    assert.equal(last, 429);
  });

  test('16. the suggestion box works without an account; the administrator manages requests and suggestions', async () => {
    const v = h.visitor('192.0.2.38');
    assert.equal((await request(v, { type: 'suggestion', topic: 'সাইট', description: '' })).status, 422);
    const s = await request(v, { type: 'suggestion', topic: 'ডার্ক মোড', description: 'রাতে পড়ার জন্য ডার্ক মোড যোগ করা হোক।' });
    assert.equal(s.status, 201);
    const sug = await h.client().get('/api/requests?type=suggestion');
    assert.deepEqual(sug.json.items.map((i: any) => i.type), ['suggestion']);
    assert.equal((await h.client().get('/api/requests?type=note')).json.items.every((i: any) => i.type === 'note'), true);

    assert.equal((await v.patch(`/api/admin/requests/${s.json.id}`, { status: 'accepted' })).status, 401);
    assert.equal((await admin.patch(`/api/admin/requests/${s.json.id}`, { status: 'under_review' })).status, 200);
    assert.equal((await admin.patch(`/api/admin/requests/${s.json.id}`, { status: 'nonsense' })).status, 422);
    assert.equal((await h.client().get('/api/requests?status=under_review')).json.items[0].id, s.json.id);
    assert.equal(typeof (await admin.get('/api/admin/overview')).json.suggestions_open, 'number');
    assert.equal((await admin.patch(`/api/admin/requests/${requestId}`, { status: 'completed', linkedNoteId: 'missing' })).status, 422);
    assert.equal((await admin.patch(`/api/admin/requests/${requestId}`, { status: 'completed', linkedNoteId: `https://x.example/notes/${noteId}` })).status, 200);
    assert.equal((await h.client().get('/api/requests')).json.items.find((i: any) => i.id === requestId).linked_note_id, noteId);
    assert.equal((await admin.del(`/api/admin/requests/${s.json.id}`)).status, 200);
    assert.equal((await admin.del(`/api/admin/requests/${s.json.id}`)).status, 404);
  });

  test('17. requests and suggestions are rate limited, and the hidden field is a bot trap here too', async () => {
    const eve = h.visitor('192.0.2.39');
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await request(eve, { type: 'other', topic: `বিষয় ${i}`, description: `বিবরণ ${i}` })).status);
    assert.equal(codes.filter((c) => c === 201).length, 8);
    assert.equal(codes.at(-1), 429);
    const n = (await h.sql('SELECT COUNT(*)::int AS n FROM note_requests')).rows[0]!.n;
    assert.equal((await request(h.visitor('192.0.2.40'), { type: 'other', topic: 'ফাঁদ', description: 'বট', website: 'x' })).status, 201);
    assert.equal((await h.sql('SELECT COUNT(*)::int AS n FROM note_requests')).rows[0]!.n, n);
  });
});

describe('the spam check (CAPTCHA) fails closed', () => {
  test('18. production without Turnstile keys refuses every public form and says so; development skips the check', async () => {
    const prod = await setup({ env: { ENVIRONMENT: 'production', TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '' } });
    try {
      assert.equal((await prod.client().get('/api/config')).json.captcha.mode, 'unavailable');
      const a = await prod.admin('p-admin@example.com');
      const t = await prod.seedTaxonomy();
      const id = (await uploadPdf(a, t, makePdf('prod', 3000))).id!;
      await a.post(`/api/admin/notes/${id}/approve`);
      await a.post(`/api/admin/notes/${id}/publish`);
      const v = prod.visitor();
      assert.equal((await v.post(`/api/notes/${id}/reports`, { description: 'এখানে একটি ভুল আছে বলে মনে হয়' })).status, 503);
      assert.equal((await v.post('/api/requests', { type: 'other', topic: 'ক', description: 'খ' })).status, 503);
      assert.equal((await v.put('/api/requests/x/vote')).status, 404);
      const warn = (await a.get('/api/admin/status')).json.warnings.map((w: any) => w.code);
      assert.ok(warn.includes('captcha_missing'));
    } finally { await prod.close(); }
    const dev = await setup({ env: { TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '' } });
    try {
      assert.equal((await dev.client().get('/api/config')).json.captcha.mode, 'off');
      const a = await dev.admin('d-admin@example.com');
      const t = await dev.seedTaxonomy();
      const id = (await uploadPdf(a, t, makePdf('dev', 3000))).id!;
      await a.post(`/api/admin/notes/${id}/approve`);
      await a.post(`/api/admin/notes/${id}/publish`);
      assert.equal((await dev.visitor().post(`/api/notes/${id}/reports`, { description: 'এখানে একটি ভুল আছে বলে মনে হয়' })).status, 201);
    } finally { await dev.close(); }
    const cfg = (await h.client().get('/api/config')).json;
    assert.deepEqual(cfg.captcha, { mode: 'turnstile', siteKey: 'site-key-test' });
    assert.ok(!JSON.stringify(cfg).includes('secret-key-test'), 'the secret key never leaves the server');
  });

  test('19. if Cloudflare cannot be reached the form is refused, not opened', async () => {
    const broken = await setup();
    try {
      (broken.deps as any).fetch = async () => { throw new Error('network down'); };
      const a = await broken.admin('b-admin@example.com');
      const t = await broken.seedTaxonomy();
      const id = (await uploadPdf(a, t, makePdf('broken', 3000))).id!;
      await a.post(`/api/admin/notes/${id}/approve`);
      await a.post(`/api/admin/notes/${id}/publish`);
      const r = await report(broken.visitor(), { description: 'এখানে একটি ভুল আছে বলে মনে হয়' }, id);
      assert.equal(r.status, 503);
    } finally { await broken.close(); }
  });
});

describe('taxonomy, search, removal requests, status page', () => {
  test('years are seeded and their search text matches the app normaliser', async () => {
    const { rows } = await h.sql('SELECT name, search_text FROM academic_years ORDER BY id');
    assert.equal(rows.length, 4);
    for (const r of rows) assert.equal(r.search_text, normalizeText(r.name), r.name);
    assert.equal((await h.client().get('/api/years')).json.items.length, 4);
  });

  test('the admin manages years, subjects and chapters; duplicates and in-use items are refused', async () => {
    const y = await admin.post('/api/admin/years', { name: 'ইন্টিগ্রেটেড', sortOrder: 5 });
    assert.equal(y.status, 201);
    assert.equal((await admin.post('/api/admin/years', { name: 'ইন্টিগ্রেটেড' })).status, 409);
    const s = await admin.post('/api/admin/subjects', { academicYearId: y.json.id, name: 'তাপগতিবিদ্যা' });
    const c = await admin.post('/api/admin/chapters', { subjectId: s.json.id, name: 'প্রথম সূত্র' });
    assert.equal(c.status, 201);
    assert.equal((await admin.post('/api/admin/chapters', { subjectId: s.json.id, name: 'প্রথম সূত্র' })).status, 409);
    assert.equal((await admin.post('/api/admin/chapters', { subjectId: 9999, name: 'x' })).status, 409);
    assert.equal((await admin.del(`/api/admin/years/${y.json.id}`)).status, 409, 'a year that still has subjects');
    assert.equal((await admin.del(`/api/admin/chapters/${c.json.id}`)).status, 200);
    assert.equal((await admin.del(`/api/admin/subjects/${s.json.id}`)).status, 200);
    assert.equal((await admin.del(`/api/admin/years/${y.json.id}`)).status, 200);
    assert.equal((await h.client().post('/api/admin/years', { name: 'x' })).status, 401);
    const tax = (await h.client().get('/api/taxonomy')).json;
    assert.ok(tax.years.length >= 4 && tax.subjects.length >= 1);
    // Renaming a chapter keeps search working.
    assert.equal((await admin.patch(`/api/admin/chapters/${ids.chapterId}`, { subjectId: ids.subjectId, name: 'টাইম ইভোলিউশন' })).status, 200);
    assert.equal((await h.client().get('/api/search?q=' + encodeURIComponent('ইভোলিউশন'))).json.items.length, 1);
    assert.equal((await h.client().get(`/api/chapters/${ids.chapterId}`)).json.notes.items.length, 1);
    assert.equal((await h.client().get(`/api/subjects/${ids.subjectId}`)).json.chapters[0].note_count, 1);
  });

  test('search is safe against SQL injection and wildcard input', async () => {
    for (const q of ["' OR 1=1 --", "%", "_", "\\", "'; DROP TABLE notes; --", '\u0000', 'a'.repeat(5000)]) {
      const r = await h.client().get('/api/search?q=' + encodeURIComponent(q));
      assert.ok([200, 400].includes(r.status), `${q.slice(0, 20)} -> ${r.status}`);
      if (r.status === 200) assert.equal(r.json.items.length, 0);
    }
    assert.equal((await h.sql('SELECT COUNT(*)::int AS n FROM notes')).rows[0]!.n > 0, true);
    assert.equal((await h.client().get('/api/years/1%20OR%201=1')).status, 404);
    assert.equal((await h.client().get('/api/notes/x%27%20OR%20%271%27=%271')).status, 404);
  });

  test('copyright removal requests: public form, rate limited, handled by the admin', async () => {
    const c = h.client('192.0.2.90');
    const body = { name: 'লেখক', email: 'author@example.com', noteReference: noteId, reason: 'আমার লেখা', evidence: 'প্রকাশিত বই', captchaToken: CAPTCHA };
    assert.equal((await c.post('/api/removal-requests', body)).status, 201);
    assert.equal((await c.post('/api/removal-requests', { ...body, email: 'bad' })).status, 422);
    const list = await admin.get('/api/admin/removal-requests');
    assert.equal(list.json.items[0].email, 'author@example.com');
    assert.equal((await admin.patch(`/api/admin/removal-requests/${list.json.items[0].id}`, { status: 'actioned', adminNote: 'সরানো হয়েছে' })).status, 200);
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await c.post('/api/removal-requests', body)).status);
    assert.equal(codes.at(-1), 429);
  });

  test('the status page reports what it can measure and is honest about what it cannot', async () => {
    const s = await admin.get('/api/admin/status');
    assert.equal(s.status, 200);
    assert.equal(s.json.database.connected, true);
    assert.ok(s.json.database.sizeBytes > 0);
    assert.equal(s.json.database.limitIsAppSetting, true);
    assert.ok(s.json.counts.admins >= 1 && s.json.counts.pdfs >= 1);
    assert.equal(s.json.captcha, 'turnstile');
    assert.equal(s.json.providerMetrics, null);
    assert.deepEqual(s.json.manualChecks.map((m: any) => m.provider), ['Neon', 'Tigris', 'Vercel']);
    assert.ok(s.json.manualChecks.every((m: any) => m.url.startsWith('https://')));
    assert.equal((await h.client().get('/api/admin/status')).status, 401);
    assert.deepEqual(s.json.warnings, []);
    assert.equal(thresholdWarning('x', 'y', 69, 100), null);
    assert.equal(thresholdWarning('x', 'y', 70, 100)?.level, 'warning');
    assert.equal(thresholdWarning('x', 'y', 95, 100)?.level, 'critical');
  });

  test('the status page warns when usage is close to the configured ceiling, and uploads past it are refused', async () => {
    const tight = await setup({ env: { TIGRIS_STORAGE_LIMIT_MB: '100' } });
    try {
      const a = await tight.admin('w-admin@example.com');
      const t = await tight.seedTaxonomy();
      const up = await uploadPdf(a, t, makePdf('warn', 3000));
      assert.equal(up.done?.status, 200);
      const MB = 1024 * 1024;
      await tight.sql('UPDATE notes SET file_size = $1', [75 * MB]);
      let s = (await a.get('/api/admin/status')).json;
      assert.deepEqual(s.warnings.map((w: any) => [w.code, w.level]), [['tigris_storage', 'warning']]);
      await tight.sql('UPDATE notes SET file_size = $1', [95 * MB]);
      s = (await a.get('/api/admin/status')).json;
      assert.deepEqual(s.warnings.map((w: any) => [w.code, w.level]), [['tigris_storage', 'critical']]);
      const pdf = makePdf('over', 3000);
      const refused = await a.post('/api/admin/uploads', { ...noteMeta(t), fileName: 'o.pdf', fileSize: 10 * MB, sha256: sha(pdf) });
      assert.equal(refused.status, 507);
      assert.equal(refused.json.error.code, 'storage_full');
      const fits = await a.post('/api/admin/uploads', { ...noteMeta(t), fileName: 'o.pdf', fileSize: 2 * MB, sha256: sha(pdf) });
      assert.equal(fits.status, 201);
    } finally { await tight.close(); }
  });
});
