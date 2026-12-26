/**
 * Administrator sign-in and sign-out. These routes sit under /api/admin-auth (not /api/admin) because they must be
 * reachable before sign-in, while every path under /api/admin is locked to signed-in administrators in app.ts.
 */
import { z } from 'zod';
import { first } from '../db.js';
import { clearSessionCookie, createSession, endSession, sessionCookie, sessionTokenFrom } from '../auth/admin.js';
import { burnTime, MAX_PASSWORD, passwordProblem, verifyPassword, hashPassword } from '../auth/password.js';
import { HttpError, json, readJson, type Router } from '../lib/http.js';
import { sha256Hex } from '../lib/crypto.js';
import { audit, ipKey, rateLimit } from '../services/guard.js';

const email = z.string().trim().toLowerCase().max(254);
const loginBody = z.object({ email, password: z.string().min(1, 'পাসওয়ার্ড লিখুন').max(MAX_PASSWORD) }).strict();
const passwordBody = z.object({ currentPassword: z.string().min(1).max(MAX_PASSWORD), newPassword: z.string().max(MAX_PASSWORD) }).strict();

const BAD_LOGIN = () => new HttpError(401, 'invalid_login', 'ইমেইল অথবা পাসওয়ার্ড সঠিক নয়।');

export function adminAuthRoutes(r: Router) {
  r.add('GET', '/api/admin-auth/me', 'public', async (c) => {
    const a = await c.getAdmin();
    return json({ admin: a ? { id: a.id, email: a.email, name: a.name } : null });
  });

  r.add('POST', '/api/admin-auth/login', 'public', async (c) => {
    const b = await readJson(c.req, loginBody);
    await rateLimit(c, `adminlogin:ip:${ipKey(c)}`, 30, 900);
    const emailKey = `adminlogin:email:${sha256Hex(b.email).slice(0, 32)}`;
    await rateLimit(c, emailKey, 10, 900);
    const row = await first<{ id: string; email: string; name: string; password_hash: string | null; disabled: boolean }>(
      c.db, 'SELECT id, email, name, password_hash, disabled FROM admins WHERE lower(email) = $1', [b.email]);
    if (!row || !row.password_hash) {
      await burnTime(b.password); // same cost as a wrong password, so the answer does not reveal which e-mails exist
      throw BAD_LOGIN();
    }
    const ok = await verifyPassword(b.password, row.password_hash);
    if (!ok || row.disabled) throw BAD_LOGIN();
    await c.db.query('DELETE FROM rate_limits WHERE key = $1', [emailKey]);
    const token = await createSession(c.db, c.cfg, row.id, c.now);
    await c.db.query('UPDATE admins SET last_login_at = to_timestamp($1) WHERE id = $2', [c.now, row.id]);
    await audit(c.db, c.now, row.id, 'admin.login', 'admin', row.id);
    return json({ admin: { id: row.id, email: row.email, name: row.name } }, 200, { 'set-cookie': sessionCookie(c.cfg, token) });
  });

  r.add('POST', '/api/admin-auth/logout', 'public', async (c) => {
    const token = sessionTokenFrom(c.cfg, c.req.headers);
    if (token) await endSession(c.db, token);
    return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie(c.cfg) });
  });

  /** Changes the signed-in administrator's own password and signs every other session out. */
  r.add('POST', '/api/admin/account/password', 'admin', async (c) => {
    const me = await c.requireAdmin();
    const b = await readJson(c.req, passwordBody);
    await rateLimit(c, `adminpw:${me.id}`, 10, 900);
    const row = await first<{ password_hash: string | null }>(c.db, 'SELECT password_hash FROM admins WHERE id = $1', [me.id]);
    if (!(await verifyPassword(b.currentPassword, row?.password_hash ?? null))) throw new HttpError(422, 'validation', 'ফর্মের তথ্য ঠিক করুন।', { currentPassword: 'বর্তমান পাসওয়ার্ড সঠিক নয়' });
    const problem = passwordProblem(b.newPassword, me.email);
    if (problem) throw new HttpError(422, 'validation', 'ফর্মের তথ্য ঠিক করুন।', { newPassword: problem });
    const hash = await hashPassword(b.newPassword);
    const keep = sha256Hex(sessionTokenFrom(c.cfg, c.req.headers) ?? '');
    await c.db.tx(async (q) => {
      await q.query('UPDATE admins SET password_hash = $1 WHERE id = $2', [hash, me.id]);
      await q.query('DELETE FROM admin_sessions WHERE admin_id = $1 AND token_hash <> $2', [me.id, keep]);
      await audit(q, c.now, me.id, 'admin.password_change', 'admin', me.id);
    });
    return json({ ok: true });
  });
}
