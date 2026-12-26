import { HttpError, type Ctx } from '../lib/http.js';
import { hmacHex, randomToken, safeEqual } from '../lib/crypto.js';
import { parseCookies, serializeCookie } from '../lib/cookies.js';
import type { Config } from '../config.js';
import type { Queryable } from '../db.js';

/** IP addresses are only ever stored (as rate-limit keys) after a keyed hash. */
export const ipKey = (c: Ctx) => hmacHex(c.cfg.appSecret, `ip:${c.ip}`).slice(0, 32);

/** What the browser needs to know about the spam check. */
export function captchaInfo(cfg: Config): { mode: 'turnstile' | 'off' | 'unavailable'; siteKey: string } {
  if (cfg.turnstile) return { mode: 'turnstile', siteKey: cfg.turnstile.siteKey };
  // Without Turnstile keys a production site refuses public submissions instead of accepting them unprotected.
  return { mode: cfg.environment === 'production' ? 'unavailable' : 'off', siteKey: '' };
}

/**
 * The spam check on every public form (Cloudflare Turnstile, free). A token is single-use and is verified with
 * Cloudflare on the server. With no keys, production refuses the request (fail closed); development and tests skip it.
 */
export async function verifyCaptcha(c: Ctx, token: string | null | undefined): Promise<void> {
  const ts = c.cfg.turnstile;
  if (!ts) {
    if (c.cfg.environment === 'production') {
      throw new HttpError(503, 'captcha_not_configured', 'ফর্মটি এখনো চালু করা হয়নি। সাইটের পরিচালককে জানান।');
    }
    return;
  }
  const failed = new HttpError(400, 'captcha_failed', 'নিরাপত্তা যাচাই সম্পন্ন হয়নি। আবার চেষ্টা করুন।');
  if (!token || token.length > 2048) throw failed;
  const form = new FormData();
  form.set('secret', ts.secretKey);
  form.set('response', token);
  form.set('remoteip', c.ip);
  let ok = false;
  try {
    const res = await c.deps.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    ok = ((await res.json()) as { success?: boolean }).success === true;
  } catch (err) {
    console.error('Turnstile verification request failed', err);
    throw new HttpError(503, 'captcha_unavailable', 'নিরাপত্তা যাচাই এখন করা যাচ্ছে না। একটু পরে চেষ্টা করুন।');
  }
  if (!ok) throw failed;
}

/** Fixed-window counter in PostgreSQL. Throws 429 once `limit` is exceeded inside the window. */
export async function rateLimit(c: Pick<Ctx, 'db' | 'now'>, key: string, limit: number, windowSeconds: number): Promise<void> {
  const { rows } = await c.db.query<{ count: number }>(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 1, to_timestamp($2))
     ON CONFLICT (key) DO UPDATE SET
       count    = CASE WHEN rate_limits.reset_at <= to_timestamp($3) THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= to_timestamp($3) THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
     RETURNING count`,
    [key, c.now + windowSeconds, c.now],
  );
  if ((rows[0]?.count ?? 0) > limit) {
    throw new HttpError(429, 'rate_limited', 'অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।', undefined, { 'retry-after': String(windowSeconds) });
  }
}

/** True the first time a key is seen inside the window (used to count one view per visitor per hour). */
export async function firstInWindow(c: Pick<Ctx, 'db' | 'now'>, key: string, windowSeconds: number): Promise<boolean> {
  const { rows } = await c.db.query<{ count: number }>(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 1, to_timestamp($2))
     ON CONFLICT (key) DO UPDATE SET
       count    = CASE WHEN rate_limits.reset_at <= to_timestamp($3) THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= to_timestamp($3) THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
     RETURNING count`,
    [key, c.now + windowSeconds, c.now],
  );
  return rows[0]?.count === 1;
}

/** CSRF defence for our own routes: state-changing requests must come from our own origin(s). */
export function assertSameOrigin(req: Request, trustedOrigins: string[], url: URL): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  const origin = req.headers.get('origin');
  if (!origin || (origin !== url.origin && !trustedOrigins.includes(origin))) {
    throw new HttpError(403, 'bad_origin', 'এই উৎস থেকে অনুরোধ গ্রহণযোগ্য নয়।');
  }
}

/** Cheap checks for public text fields. Returns a Bengali message, or null when the text looks fine. */
export function spamProblem(...texts: (string | null | undefined)[]): string | null {
  const all = texts.filter(Boolean).join('\n');
  const links = all.match(/https?:\/\/|www\./gi)?.length ?? 0;
  if (links > 1) return 'একটির বেশি লিংক দেওয়া যাবে না।';
  if (/(.)\1{14,}/u.test(all)) return 'লেখাটি ঠিকভাবে লিখুন।';
  return null;
}

// ---- Anonymous voter id: a random id in an HttpOnly cookie; only a keyed hash of it is stored ----
export const DEVICE_COOKIE = 'pn_dev';
const DEVICE_MAX_AGE = 400 * 86400;

const deviceSig = (cfg: Config, id: string) => hmacHex(cfg.appSecret, `device:${id}`).slice(0, 24);

/** The visitor's device id when they already hold a valid, untampered cookie; otherwise null. */
export function readDeviceId(c: Pick<Ctx, 'req' | 'cfg'>): string | null {
  const v = parseCookies(c.req.headers.get('cookie')).get(DEVICE_COOKIE);
  const m = /^([A-Za-z0-9_-]{22})\.([0-9a-f]{24})$/.exec(v ?? '');
  return m && safeEqual(m[2]!, deviceSig(c.cfg, m[1]!)) ? m[1]! : null;
}

export function newDeviceCookie(cfg: Config): { id: string; header: string } {
  const id = randomToken(16); // 16 random bytes = 22 URL-safe characters
  return { id, header: serializeCookie(DEVICE_COOKIE, `${id}.${deviceSig(cfg, id)}`, { maxAgeSeconds: DEVICE_MAX_AGE, secure: cfg.environment === 'production', sameSite: 'Lax' }) };
}

/** What is stored for a vote. It cannot be turned back into the cookie, and it holds no IP address. */
export const voterHash = (cfg: Config, deviceId: string) => hmacHex(cfg.appSecret, `voter:${deviceId}`).slice(0, 40);

export function audit(q: Queryable, nowSec: number, actorId: string | null, action: string, targetType: string, targetId: string | number | null, details?: unknown) {
  return q.query(
    'INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, created_at) VALUES ($1, $2, $3, $4, $5, to_timestamp($6))',
    [actorId, action, targetType, targetId === null ? null : String(targetId), details === undefined ? null : JSON.stringify(details), nowSec],
  );
}
