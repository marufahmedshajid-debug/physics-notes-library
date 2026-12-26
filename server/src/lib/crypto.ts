// Thin wrappers over node:crypto (Vercel's Node.js runtime). No custom primitives.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256Hex = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const hmacHex = (secret: string, message: string) => createHmac('sha256', secret).update(message).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
