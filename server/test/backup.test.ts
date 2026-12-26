import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { backupFiles, backupMetadata, restoreFiles } from '../src/backup.js';
import { makePdf, setup, uploadPdf, type Harness } from './harness.js';

describe('backup and restore of PDFs and metadata', () => {
  let h: Harness;
  let dir: string;
  const ids: string[] = [];
  before(async () => {
    h = await setup();
    dir = await mkdtemp(join(tmpdir(), 'pn-backup-'));
    const admin = await h.admin('backup-admin@example.com');
    const t = await h.seedTaxonomy();
    for (const n of ['এক', 'দুই', 'তিন']) {
      const r = await uploadPdf(admin, t, makePdf(`backup-${n}`, 4000), `ব্যাকআপ ${n}`);
      assert.equal(r.done?.status, 200);
      ids.push(r.id!);
    }
  });
  after(async () => { await rm(dir, { recursive: true, force: true }); await h.close(); });

  test('metadata export lists every note and the subject tree, without derived search columns', async () => {
    const r = await backupMetadata(h.pool, dir, new Date('2026-12-19T00:00:00Z'));
    assert.equal(r.notes, 3);
    const data = JSON.parse(await readFile(r.file, 'utf8'));
    assert.equal(data.notes.length, 3);
    assert.equal(data.taxonomy.years.length, 4);
    assert.ok(data.notes.every((n: any) => n.storage_key && n.checksum && n.search_full === undefined));
    assert.doesNotMatch(JSON.stringify(data), /password|secret/i);
  });

  test('files are downloaded, verified against the stored SHA-256, and skipped on the second run', async () => {
    const out = join(dir, 'files');
    const first = await backupFiles(h.pool, h.deps.storage, out);
    assert.deepEqual([first.downloaded, first.skipped, first.problems], [3, 0, []]);
    assert.equal((await readdir(out)).length, 3);
    const again = await backupFiles(h.pool, h.deps.storage, out);
    assert.deepEqual([again.downloaded, again.skipped], [0, 3]);
  });

  test('restore puts back only the PDFs that are missing, and the restored bytes are identical', async () => {
    const out = join(dir, 'files');
    const row = (await h.sql<{ storage_key: string; checksum: string }>('SELECT storage_key, checksum FROM notes WHERE id = $1', [ids[0]])).rows[0]!;
    await h.deps.storage.delete(row.storage_key);
    assert.equal(await h.deps.storage.head(row.storage_key), null);
    const r = await restoreFiles(h.pool, h.deps.storage, out);
    assert.deepEqual([r.present, r.restored, r.problems], [2, 1, []]);
    assert.ok(await h.deps.storage.head(row.storage_key));
    const check = await h.deps.storage.sha256(row.storage_key);
    assert.equal(check.sha256, row.checksum);
    const second = await restoreFiles(h.pool, h.deps.storage, out);
    assert.deepEqual([second.present, second.restored], [3, 0]);
  });

  test('a damaged backup file is refused instead of being uploaded', async () => {
    const out = join(dir, 'files');
    const row = (await h.sql<{ storage_key: string }>('SELECT storage_key FROM notes WHERE id = $1', [ids[1]])).rows[0]!;
    await h.deps.storage.delete(row.storage_key);
    await writeFile(join(out, `${ids[1]}.pdf`), makePdf('tampered', 4000));
    const r = await restoreFiles(h.pool, h.deps.storage, out);
    assert.equal(r.restored, 0);
    assert.match(r.problems.join('\n'), /does not match the checksum/);
    assert.equal(await h.deps.storage.head(row.storage_key), null, 'nothing was written to the bucket');
  });

  test('a missing backup file is reported, not silently ignored', async () => {
    const r = await restoreFiles(h.pool, h.deps.storage, join(dir, 'empty-folder'));
    assert.ok(r.problems.some((p) => p.startsWith(ids[1]!)));
  });
});

describe('backup and restore of public submissions (reports with screenshots, requests, votes)', () => {
  let h: Harness;
  let dir: string;
  let reportId = '';
  let imageKey = '';
  const shot = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 9), Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])]);
  before(async () => {
    h = await setup();
    dir = await mkdtemp(join(tmpdir(), 'pn-backup-community-'));
    const admin = await h.admin('backup-admin2@example.com');
    const t = await h.seedTaxonomy();
    const note = (await uploadPdf(admin, t, makePdf('community-backup', 4000), 'কমিউনিটি ব্যাকআপ')).id!;
    await admin.post(`/api/admin/notes/${note}/approve`);
    await admin.post(`/api/admin/notes/${note}/publish`);
    const v = h.visitor();
    const made = await v.post(`/api/notes/${note}/reports`, { description: 'স্ক্রিনশটসহ একটি রিপোর্ট', imageType: 'image/png', captchaToken: 'good-token' });
    assert.equal(made.status, 201, made.text);
    reportId = made.json.id;
    const put = await v.call('PUT', made.json.upload.path, { body: new Uint8Array(shot), headers: { 'content-type': 'image/png', 'x-upload-token': made.json.upload.token } });
    assert.equal(put.status, 200, put.text);
    imageKey = (await h.sql<{ image_key: string }>('SELECT image_key FROM mistake_reports WHERE id = $1', [reportId])).rows[0]!.image_key;
    const req = await v.post('/api/requests', { type: 'note', academicYearId: 2, subject: 'তাপগতিবিদ্যা', chapter: 'এনট্রপি', topic: 'কার্নো চক্র', description: 'দরকার', captchaToken: 'good-token' });
    assert.equal(req.status, 201, req.text);
    assert.equal((await v.put(`/api/requests/${req.json.id}/vote`, { captchaToken: 'good-token' })).status, 200);
  });
  after(async () => { await rm(dir, { recursive: true, force: true }); await h.close(); });

  test('metadata includes reports, requests and votes, with no reporter identity, IP address or admin secret', async () => {
    const r = await backupMetadata(h.pool, dir, new Date('2026-12-25T00:00:00Z'));
    const data = JSON.parse(await readFile(r.file, 'utf8'));
    assert.equal(data.community.reports.length, 1);
    assert.equal(data.community.requests.length, 1);
    assert.equal(data.community.votes.length, 1);
    assert.match(data.community.votes[0].voter_hash, /^[0-9a-f]{40}$/);
    const text = JSON.stringify(data.community);
    assert.doesNotMatch(text, /password|198\.51\.100|@example\.com/i);
  });

  test('the screenshot is saved with the PDFs, and restore puts back a screenshot that was lost from the bucket', async () => {
    const out = join(dir, 'files');
    const saved = await backupFiles(h.pool, h.deps.storage, out);
    assert.deepEqual([saved.downloaded, saved.images, saved.problems], [1, 1, []]);
    assert.deepEqual(await readFile(join(out, 'report-images', reportId)), shot);
    await h.deps.storage.delete(imageKey);
    assert.equal(await h.deps.storage.head(imageKey), null);
    const back = await restoreFiles(h.pool, h.deps.storage, out);
    assert.deepEqual([back.present, back.restored, back.problems], [1, 1, []]);
    const res = await h.deps.storage.get(imageKey);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), shot);
  });

  test('a screenshot backup whose size does not match the database is refused', async () => {
    const out = join(dir, 'files');
    await h.deps.storage.delete(imageKey);
    await writeFile(join(out, 'report-images', reportId), Buffer.alloc(10, 1));
    const r = await restoreFiles(h.pool, h.deps.storage, out);
    assert.equal(r.restored, 0);
    assert.match(r.problems.join('\n'), /screenshot missing in the bucket and no matching backup file/);
    assert.equal(await h.deps.storage.head(imageKey), null);
  });
});
