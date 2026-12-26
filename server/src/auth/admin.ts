/**
 * Administrator sign-in. Students have no accounts at all; this is the only authentication in the app.
 *
 * - Passwords: scrypt (auth/password.ts).
 * - Sessions: a random 256-bit value in an HttpOnly, SameSite=Strict cookie. The database stores only its SHA-256.
 * - Every request re-reads the administrator row, so disabling an account ends its sessions at once.
 * - There is no registration endpoint and no password-reset e-mail. Accounts are created and passwords changed
 *   from the command line with DATABASE_URL access (`npm run admin`, docs/ADMIN-AUTH.md).
 */
import { first, type Db, type Queryable } from '../db.js';
import type { Config } from '../config.js';
import type { Deps } from '../deps.js';
import { parseCookies, serializeCookie } from '../lib/cookies.js';
import { randomToken, sha256Hex } from '../lib/crypto.js';
import { hashPassword, passwordProblem } from './password.js';

export interface Admin {
  id: string;
  email: string;
  name: string;
}

const IDLE_SECONDS = 24 * 3600;
const TOUCH_EVERY_SECONDS = 300;

export const sessionCookieName = (cfg: Pick<Config, 'environment'>) => (cfg.environment === 'production' ? '__Host-pn_admin' : 'pn_admin');

export function sessionCookie(cfg: Config, token: string): string {
  return serializeCookie(sessionCookieName(cfg), token, { maxAgeSeconds: cfg.adminSessionDays * 86400, secure: cfg.environment === 'production', sameSite: 'Strict' });
}
export function clearSessionCookie(cfg: Config): string {
  return serializeCookie(sessionCookieName(cfg), '', { maxAgeSeconds: 0, secure: cfg.environment === 'production', sameSite: 'Strict' });
}

export function sessionTokenFrom(cfg: Config, headers: Headers): string | null {
  const v = parseCookies(headers.get('cookie')).get(sessionCookieName(cfg));
  return v && /^[A-Za-z0-9_-]{40,60}$/.test(v) ? v : null;
}

/** Resolves the cookie to an administrator, or null. Nothing the browser sends is trusted beyond the random token. */
export async function loadAdmin(deps: Deps, headers: Headers, nowSec: number): Promise<Admin | null> {
  const token = sessionTokenFrom(deps.cfg, headers);
  if (!token) return null;
  const hash = sha256Hex(token);
  const row = await first<{ id: string; email: string; name: string; last_seen: number }>(
    deps.db,
    `SELECT a.id, a.email, a.name, extract(epoch from s.last_seen_at)::float8 AS last_seen
       FROM admin_sessions s JOIN admins a ON a.id = s.admin_id
      WHERE s.token_hash = $1 AND s.expires_at > to_timestamp($2) AND s.last_seen_at > to_timestamp($3) AND NOT a.disabled`,
    [hash, nowSec, nowSec - IDLE_SECONDS],
  );
  if (!row) return null;
  if (nowSec - row.last_seen > TOUCH_EVERY_SECONDS) {
    await deps.db.query('UPDATE admin_sessions SET last_seen_at = to_timestamp($1) WHERE token_hash = $2', [nowSec, hash]);
  }
  return { id: row.id, email: row.email, name: row.name };
}

export async function createSession(db: Queryable, cfg: Config, adminId: string, nowSec: number): Promise<string> {
  const token = randomToken(32);
  await db.query(
    'INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at, last_seen_at) VALUES ($1, $2, to_timestamp($3), to_timestamp($4), to_timestamp($3))',
    [sha256Hex(token), adminId, nowSec, nowSec + cfg.adminSessionDays * 86400],
  );
  return token;
}

export async function endSession(db: Queryable, token: string): Promise<void> {
  await db.query('DELETE FROM admin_sessions WHERE token_hash = $1', [sha256Hex(token)]);
}

// ---- Accounts (used by the command line tool and the tests; there is no web endpoint that creates one) ----

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
export const normalizeEmail = (e: string) => e.trim().toLowerCase();

export async function createAdmin(db: Db, input: { email: string; name: string; password: string }, nowSec: number): Promise<Admin> {
  const email = normalizeEmail(input.email);
  if (!EMAIL.test(email) || email.length > 254) throw new Error('সঠিক ইমেইল দিন।');
  const name = input.name.trim();
  if (!name || name.length > 100) throw new Error('নাম ১–১০০ অক্ষরের হতে হবে।');
  const problem = passwordProblem(input.password, email);
  if (problem) throw new Error(problem);
  const id = crypto.randomUUID();
  const hash = await hashPassword(input.password);
  try {
    await db.query('INSERT INTO admins (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, to_timestamp($5))', [id, email, name, hash, nowSec]);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new Error('এই ইমেইলে আগেই অ্যাডমিন আছে।');
    throw err;
  }
  return { id, email, name };
}

/** Sets a new password and signs the administrator out everywhere. Returns false when there is no such administrator. */
export async function setAdminPassword(db: Db, emailRaw: string, password: string, nowSec: number): Promise<boolean> {
  const email = normalizeEmail(emailRaw);
  const problem = passwordProblem(password, email);
  if (problem) throw new Error(problem);
  const hash = await hashPassword(password);
  return db.tx(async (q) => {
    const row = await first<{ id: string }>(q, 'UPDATE admins SET password_hash = $1 WHERE lower(email) = $2 RETURNING id', [hash, email]);
    if (!row) return false;
    await q.query('DELETE FROM admin_sessions WHERE admin_id = $1', [row.id]);
    await q.query('INSERT INTO audit_logs (actor_id, action, target_type, target_id, created_at) VALUES (NULL, $1, $2, $3, to_timestamp($4))', ['admin.password_set_cli', 'admin', row.id, nowSec]);
    return true;
  });
}

export async function setAdminDisabled(db: Db, emailRaw: string, disabled: boolean): Promise<boolean> {
  const email = normalizeEmail(emailRaw);
  return db.tx(async (q) => {
    const row = await first<{ id: string }>(q, 'UPDATE admins SET disabled = $1 WHERE lower(email) = $2 RETURNING id', [disabled, email]);
    if (!row) return false;
    if (disabled) await q.query('DELETE FROM admin_sessions WHERE admin_id = $1', [row.id]);
    return true;
  });
}

export async function listAdmins(db: Queryable) {
  return (await db.query<{ email: string; name: string; disabled: boolean; has_password: boolean; last_login_at: string | null }>(
    'SELECT email, name, disabled, (password_hash IS NOT NULL) AS has_password, last_login_at FROM admins ORDER BY created_at, id')).rows;
}
