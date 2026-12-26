/**
 * Password hashing for administrator accounts, using scrypt from node:crypto (nothing is written by hand).
 * Stored form:  scrypt$N$r$p$salt$hash   (salt and hash are base64url). The parameters travel with the hash,
 * so they can be raised later without locking anyone out.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_BYTES = 64;
const MAX_MEMORY = 128 * 1024 * 1024;

export const MIN_ADMIN_PASSWORD = 12;
export const MAX_PASSWORD = 128;

function derive(password: string, salt: Buffer, n: number, r: number, p: number, keyBytes: number): Promise<Buffer> {
  const options: ScryptOptions = { N: n, r, p, maxmem: MAX_MEMORY };
  return new Promise((resolve, reject) => {
    scryptCb(password.normalize('NFKC'), salt, keyBytes, options, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEY_BYTES);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !r || !p || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  try {
    const actual = await derive(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p), expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

let dummy: Promise<string> | undefined;
/** Verifies against a throwaway hash so that an unknown e-mail address costs the same time as a wrong password. */
export async function burnTime(password: string): Promise<void> {
  dummy ??= hashPassword('not-a-real-password');
  await verifyPassword(password, await dummy);
}

/** Returns a Bengali message when the password is not acceptable for an administrator, otherwise null. */
export function passwordProblem(password: string, email?: string): string | null {
  if (password.length < MIN_ADMIN_PASSWORD) return `পাসওয়ার্ড কমপক্ষে ${MIN_ADMIN_PASSWORD} অক্ষরের হতে হবে।`;
  if (password.length > MAX_PASSWORD) return `পাসওয়ার্ড সর্বোচ্চ ${MAX_PASSWORD} অক্ষরের হতে পারে।`;
  if (email && password.toLowerCase().includes(email.toLowerCase().split('@')[0]!) && email.split('@')[0]!.length >= 4) return 'পাসওয়ার্ডে ইমেইলের অংশ রাখবেন না।';
  if (new Set(password).size < 5) return 'পাসওয়ার্ডে আরও বৈচিত্র্য রাখুন।';
  return null;
}
