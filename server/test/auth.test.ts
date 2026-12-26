import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Router } from '../src/lib/http.js';
import { adminAuthRoutes } from '../src/routes/admin-auth.js';
import { adminRoutes as registerAdminRoutes } from '../src/routes/admin.js';
import { communityRoutes } from '../src/routes/community.js';
import { fileRoutes } from '../src/routes/files.js';
import { publicRoutes } from '../src/routes/public.js';
import { statusRoutes } from '../src/routes/status.js';
import { createAdmin, setAdminDisabled, setAdminPassword } from '../src/auth/admin.js';
import { hashPassword, passwordProblem, verifyPassword } from '../src/auth/password.js';
import { ADMIN_PASSWORD, setup, type Harness } from './harness.js';

let h: Harness;
before(async () => { h = await setup(); });
after(async () => { await h.close(); });

const nowSec = () => Math.floor(h.clock.now / 1000);

function allRoutes() {
  const router = new Router();
  for (const register of [publicRoutes, adminAuthRoutes, fileRoutes, communityRoutes, statusRoutes, registerAdminRoutes]) register(router);
  return router.list();
}

describe('students have no accounts at all', () => {
  test('1. the route table has no student registration, login, profile, reset, session or "me" route', () => {
    for (const r of allRoutes()) {
      if (r.path === '/api/admin-auth/me' || r.path === '/api/admin-auth/login' || r.path === '/api/admin-auth/logout') continue; // the administrators' own sign-in
      assert.doesNotMatch(r.path, /\/(auth|register|sign-?up|sign-?in|signup|signin|profile|reset-password|forgot|verify|google|oauth|me|my-[a-z]+)(\/|$)/i, `${r.method} ${r.path}`);
      assert.ok(r.access === 'public' || r.access === 'admin', `${r.method} ${r.path} has the access level ${r.access}`);
    }
  });

  test('2. the old student endpoints answer 404 (they are gone, not merely hidden)', async () => {
    const c = h.client();
    const posts = ['/api/auth/sign-up/email', '/api/auth/sign-in/email', '/api/auth/sign-in/social', '/api/auth/request-password-reset',
      '/api/auth/reset-password', '/api/auth/sign-out', '/api/auth/send-verification-email', '/api/auth/change-password'];
    for (const p of posts) assert.equal((await c.post(p, { email: 'a@example.com', password: 'whatever-password-1' })).status, 404, p);
    for (const p of ['/api/me', '/api/auth/get-session', '/api/auth/session', '/api/me/profile', '/api/me/downloads', '/api/me/favorites',
      '/api/me/reports', '/api/me/requests', '/api/reset-password/abc', '/api/auth/callback/google']) {
      assert.equal((await c.get(p)).status, 404, p);
    }
    assert.equal((await c.patch('/api/me/profile', { fullName: 'x' })).status, 404);
  });

  test('3. the database has no student table or column left', async () => {
    const { rows } = await h.sql<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
    const names = rows.map((r) => r.table_name);
    for (const gone of ['user', 'session', 'account', 'verification', 'rateLimit', 'password_reset_links']) assert.ok(!names.includes(gone), `table ${gone} still exists`);
    for (const need of ['admins', 'admin_sessions', 'notes', 'mistake_reports', 'note_requests', 'note_request_votes', 'audit_logs', 'rate_limits']) assert.ok(names.includes(need), `table ${need} is missing`);
    const cols = (await h.sql<{ table_name: string; column_name: string }>(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`)).rows;
    assert.deepEqual(cols.filter((c) => /download/i.test(c.column_name) || (c.column_name === 'user_id')), [], 'no download counter and no user_id column anywhere');
  });
});

describe('administrator sign-in', () => {
  test('4. login works; the cookie is HttpOnly + SameSite=Strict; the password is stored as a scrypt hash and the session only as a SHA-256', async () => {
    await createAdmin(h.db, { email: 'boss@example.com', name: 'প্রধান অ্যাডমিন', password: ADMIN_PASSWORD }, nowSec());
    const c = h.client();
    const r = await c.adminLogin('Boss@Example.com');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.admin.email, 'boss@example.com');
    assert.ok(!('password_hash' in r.json.admin) && !r.text.includes('scrypt$'));
    const sc = r.headers.get('set-cookie')!;
    assert.match(sc, /^pn_admin=/);
    assert.match(sc, /HttpOnly/i);
    assert.match(sc, /SameSite=Strict/i);
    assert.match(sc, /Path=\//i);
    assert.equal((await c.get('/api/admin-auth/me')).json.admin.email, 'boss@example.com');
    assert.equal((await c.get('/api/admin/overview')).status, 200);

    const stored = (await h.sql<{ password_hash: string }>(`SELECT password_hash FROM admins WHERE email = 'boss@example.com'`)).rows[0]!.password_hash;
    assert.match(stored, /^scrypt\$32768\$8\$1\$/);
    assert.ok(!stored.includes(ADMIN_PASSWORD));
    const token = c.cookies.get('pn_admin')!;
    const sessions = (await h.sql<{ token_hash: string }>('SELECT token_hash FROM admin_sessions')).rows.map((s) => s.token_hash);
    assert.ok(sessions.length >= 1 && !sessions.includes(token), 'the raw cookie value is not stored');
  });

  test('5. wrong password, unknown e-mail, disabled account and an account with no password all get the same answer', async () => {
    const bad = await h.client().post('/api/admin-auth/login', { email: 'boss@example.com', password: 'wrong-password-1234' });
    const unknown = await h.client().post('/api/admin-auth/login', { email: 'nobody@example.com', password: 'wrong-password-1234' });
    assert.equal(bad.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(bad.json, unknown.json);

    await createAdmin(h.db, { email: 'off@example.com', name: 'বন্ধ', password: ADMIN_PASSWORD }, nowSec());
    await setAdminDisabled(h.db, 'off@example.com', true);
    const disabled = await h.client().adminLogin('off@example.com');
    assert.equal(disabled.status, 401);
    assert.deepEqual(disabled.json, bad.json);

    // An administrator carried over by the migration has no password until one is set from the command line.
    await h.sql(`INSERT INTO admins (id, email, name, password_hash) VALUES ('legacy-1', 'legacy@example.com', 'পুরনো', NULL)`);
    const nopass = await h.client().adminLogin('legacy@example.com');
    assert.equal(nopass.status, 401);
    assert.deepEqual(nopass.json, bad.json);
    assert.equal((await h.client().post('/api/admin-auth/login', { email: 'legacy@example.com', password: '' })).status, 422);
  });

  test('6. logout destroys the session on the server (a copied cookie stops working)', async () => {
    const a = await h.admin('logout@example.com');
    const cookie = `pn_admin=${a.cookies.get('pn_admin')}`;
    assert.equal((await a.get('/api/admin/overview')).status, 200);
    const out = await a.post('/api/admin-auth/logout');
    assert.equal(out.status, 200);
    assert.match(out.headers.get('set-cookie')!, /Max-Age=0/i);
    assert.equal((await a.get('/api/admin/overview')).status, 401);
    assert.equal((await h.client().get('/api/admin/overview', { headers: { cookie } })).status, 401);
  });

  test('7. sessions end after the absolute lifetime and after 24 hours without use', async () => {
    const a = await h.admin('expiry@example.com');
    const start = h.clock.now;
    try {
      h.clock.now = start + 20 * 3600_000;
      assert.equal((await a.get('/api/admin/overview')).status, 200, 'still valid after 20 hours');
      h.clock.now = start + 20 * 3600_000 + 23 * 3600_000;
      assert.equal((await a.get('/api/admin/overview')).status, 200, 'regular use keeps it alive (idle limit is 24 h)');
      h.clock.now += 25 * 3600_000;
      assert.equal((await a.get('/api/admin/overview')).status, 401, 'idle for more than 24 hours');
      const b = await h.admin('expiry2@example.com');
      const t = h.clock.now;
      for (let hours = 20; hours <= 160; hours += 20) { h.clock.now = t + hours * 3600_000; assert.equal((await b.get('/api/admin/overview')).status, 200, `after ${hours} hours`); }
      h.clock.now = t + 7 * 86400_000 + 1000;
      assert.equal((await b.get('/api/admin/overview')).status, 401, 'absolute lifetime of 7 days is over');
    } finally { h.clock.now = Date.now(); }
  });

  test('8. disabling an administrator ends their open session at once; a new password signs them out everywhere', async () => {
    const a = await h.admin('victim-admin@example.com');
    assert.equal((await a.get('/api/admin/overview')).status, 200);
    await setAdminDisabled(h.db, 'victim-admin@example.com', true);
    assert.equal((await a.get('/api/admin/overview')).status, 401);
    assert.equal((await h.client().adminLogin('victim-admin@example.com')).status, 401);
    await setAdminDisabled(h.db, 'victim-admin@example.com', false);
    const b = await h.client().adminLogin('victim-admin@example.com');
    assert.equal(b.status, 200);

    const c = await h.admin('rotate@example.com');
    await setAdminPassword(h.db, 'rotate@example.com', 'a-brand-new-password-7', nowSec());
    assert.equal((await c.get('/api/admin/overview')).status, 401);
    assert.equal((await h.client().adminLogin('rotate@example.com')).status, 401, 'old password refused');
    assert.equal((await h.client().adminLogin('rotate@example.com', 'a-brand-new-password-7')).status, 200);
    assert.equal((await h.sql(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = 'admin.password_set_cli'`)).rows[0]!.n, 1);
  });

  test('9. changing the password needs the current one, enforces the policy and keeps only the current session', async () => {
    const a = await h.admin('changer@example.com');
    const other = h.client();
    assert.equal((await other.adminLogin('changer@example.com')).status, 200);
    assert.equal((await a.post('/api/admin/account/password', { currentPassword: 'wrong-wrong-12345', newPassword: 'fresh-password-33' })).status, 422);
    assert.equal((await a.post('/api/admin/account/password', { currentPassword: ADMIN_PASSWORD, newPassword: 'short' })).status, 422);
    assert.equal((await a.post('/api/admin/account/password', { currentPassword: ADMIN_PASSWORD, newPassword: 'changer@example.com' })).status, 422, 'not the e-mail address');
    assert.equal((await a.post('/api/admin/account/password', { currentPassword: ADMIN_PASSWORD, newPassword: 'fresh-password-33' })).status, 200);
    assert.equal((await a.get('/api/admin/overview')).status, 200, 'this session stays');
    assert.equal((await other.get('/api/admin/overview')).status, 401, 'the other session is gone');
    assert.equal((await h.client().adminLogin('changer@example.com', 'fresh-password-33')).status, 200);
    assert.equal((await h.client().post('/api/admin/account/password', { currentPassword: 'x', newPassword: 'fresh-password-44' })).status, 401);
  });

  test('10. password policy and hashing helpers', async () => {
    assert.ok(passwordProblem('short'));
    assert.ok(passwordProblem('a'.repeat(129)));
    assert.equal(passwordProblem('long-enough-passphrase'), null);
    const hash = await hashPassword('long-enough-passphrase');
    assert.equal(await verifyPassword('long-enough-passphrase', hash), true);
    assert.equal(await verifyPassword('long-enough-passphrasf', hash), false);
    assert.equal(await verifyPassword('anything', null), false);
    assert.equal(await verifyPassword('anything', 'not-a-hash'), false);
    assert.notEqual(hash, await hashPassword('long-enough-passphrase'), 'each hash has its own salt');
    await assert.rejects(() => createAdmin(h.db, { email: 'weak@example.com', name: 'দুর্বল', password: 'short' }, nowSec()));
    await assert.rejects(() => createAdmin(h.db, { email: 'boss@example.com', name: 'দ্বিতীয়', password: ADMIN_PASSWORD }, nowSec()), /আগেই/);
  });

  test('11. login is rate limited per address and per account; a success clears the account counter', async () => {
    const c = h.client('192.0.2.200');
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await c.post('/api/admin-auth/login', { email: 'boss@example.com', password: 'wrong-password-1234' })).status;
    assert.equal(last, 429);
    assert.equal((await h.client('192.0.2.201').adminLogin('boss@example.com')).status, 429, 'locked for this window even from another address');
    await createAdmin(h.db, { email: 'clear@example.com', name: 'পরিষ্কার', password: ADMIN_PASSWORD }, nowSec());
    const d = h.client('192.0.2.202');
    for (let i = 0; i < 5; i++) await d.post('/api/admin-auth/login', { email: 'clear@example.com', password: 'wrong-password-1234' });
    assert.equal((await d.adminLogin('clear@example.com')).status, 200);
    for (let i = 0; i < 8; i++) assert.equal((await h.client(`192.0.2.${210 + i}`).post('/api/admin-auth/login', { email: 'clear@example.com', password: 'wrong-password-1234' })).status, 401);
  });

  test('12. CSRF: login, logout and every admin write need our own Origin', async () => {
    const a = await h.admin('csrf@example.com');
    assert.equal((await a.call('POST', '/api/admin-auth/login', { json: { email: 'csrf@example.com', password: ADMIN_PASSWORD }, origin: 'https://evil.example' })).status, 403);
    assert.equal((await a.call('POST', '/api/admin-auth/logout', { json: {}, origin: null })).status, 403);
    assert.equal((await a.call('POST', '/api/admin/years', { json: { name: 'x' }, origin: 'https://evil.example' })).status, 403);
    assert.equal((await a.get('/api/admin/overview')).status, 200, 'the session survived those attempts');
  });

  test('13. in production the cookie is __Host- prefixed and Secure', async () => {
    const p = await setup({ env: { ENVIRONMENT: 'production' } });
    try {
      const a = await p.admin('prod@example.com');
      assert.ok(a.cookies.has('__Host-pn_admin'));
      const r = await p.client().adminLogin('prod@example.com');
      const sc = r.headers.get('set-cookie')!;
      assert.match(sc, /^__Host-pn_admin=/);
      assert.match(sc, /Secure/i);
      assert.match(sc, /Path=\//i);
      assert.doesNotMatch(sc, /Domain=/i);
      assert.equal((await a.get('/api/admin/overview')).status, 200);
    } finally { await p.close(); }
  });
});

describe('every administrative route is locked', () => {
  test('14. each route under /api/admin is declared admin-only; visitors get 401 on all of them, and the session is never read from headers', async () => {
    const all = allRoutes();
    assert.ok(all.length > 40, `expected the full route table, got ${all.length}`);
    const anon = h.client();
    const a = await h.admin('walker@example.com');
    let walked = 0;
    for (const r of all) {
      const path = r.path.replace(/:\w+/g, 'x');
      if (path.startsWith('/api/admin/')) assert.equal(r.access, 'admin', `${r.method} ${r.path} is under /api/admin but is not admin-only`);
      if (r.access !== 'admin') continue;
      walked++;
      const opts = r.method === 'GET' ? {} : { json: {} };
      assert.equal((await anon.call(r.method, path, opts)).status, 401, `anon ${r.method} ${path}`);
      const sneaky = await anon.call(r.method, path, { ...opts, headers: { 'x-role': 'admin', authorization: 'Bearer admin', 'x-admin': '1' } });
      assert.equal(sneaky.status, 401, `headers do not grant access: ${r.method} ${path}`);
      const signedIn = await a.call(r.method, path, opts);
      assert.notEqual(signedIn.status, 401, `admin ${r.method} ${path}`);
      assert.notEqual(signedIn.status, 403, `admin ${r.method} ${path}`);
    }
    assert.ok(walked >= 30, `walked ${walked} admin routes`);
  });

  test('15. admin-only data is not reachable through public routes', async () => {
    const anon = h.client();
    for (const p of ['/api/admin/overview', '/api/admin/status', '/api/admin/notes', '/api/admin/reports', '/api/admin/removal-requests', '/api/admin/activity', '/api/admin/reports/x/image', '/api/admin/notes/x/pdf']) {
      assert.equal((await anon.get(p)).status, 401, p);
    }
  });
});
