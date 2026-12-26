/**
 * Pure helpers for reading a PDF in pieces: the Range header parser and the short-lived tokens.
 *
 * Why pieces: the site never answers "give me the whole file". The viewer asks for byte ranges, each at most
 * `maxBytes` long (so every response stays far below Vercel's 4.5 MB function-response limit), and a request without
 * a Range header is refused. This is a speed bump, not copy protection: anyone who can read the pages in a
 * browser can also send the same range requests by hand.
 */
import { createHmac } from 'node:crypto';
import { safeEqual } from '../lib/crypto.js';

export interface ByteRange { start: number; end: number }

/**
 * `bytes=a-b`, `bytes=a-` and `bytes=-n` (one range only). The end is clamped to the file and to `maxBytes`,
 * which RFC 9110 allows (a server may send less than was asked for).
 * Returns null when there is no usable header, 'unsatisfiable' when it starts beyond the file.
 */
export function parseRange(header: string | null, size: number, maxBytes: number): ByteRange | 'unsatisfiable' | null {
  if (!header || size <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (!(suffix > 0)) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Number(m[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return 'unsatisfiable';
  }
  if (start >= size) return 'unsatisfiable';
  end = Math.min(end, size - 1, start + maxBytes - 1);
  return { start, end };
}

// ---- Tokens: base64url(subject) . expiry . HMAC. Stateless, bound to one purpose and one subject. ----
const sign = (secret: string, purpose: string, subject: string, exp: number) =>
  createHmac('sha256', secret).update(`${purpose}\n${subject}\n${exp}`).digest('base64url');

export function makeToken(secret: string, purpose: 'view' | 'reportimg', subject: string, expiresAtSec: number): string {
  return `${Buffer.from(subject).toString('base64url')}.${expiresAtSec}.${sign(secret, purpose, subject, expiresAtSec)}`;
}

/** The subject when the token is genuine and unexpired, 'expired' when only the time ran out, otherwise null. */
export function readToken(secret: string, purpose: 'view' | 'reportimg', token: string, nowSec: number): string | 'expired' | null {
  const m = /^([A-Za-z0-9_-]{1,200})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const subject = Buffer.from(m[1]!, 'base64url').toString();
  const exp = Number(m[2]);
  if (!safeEqual(m[3]!, sign(secret, purpose, subject, exp))) return null;
  return exp <= nowSec ? 'expired' : subject;
}
