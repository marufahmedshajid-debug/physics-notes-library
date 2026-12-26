/** Strict checks for screenshots that anonymous visitors attach to mistake reports. Nothing here trusts the browser. */
import { HttpError } from '../lib/errors.js';

export interface ImageKind { mime: 'image/png' | 'image/jpeg' | 'image/webp'; ext: 'png' | 'jpg' | 'webp' }

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

/** Recognises PNG, JPEG and WebP by their real structure (signature and end marker). GIF, SVG and everything else is refused. */
export function detectImage(b: Uint8Array): ImageKind | null {
  if (b.byteLength < 32) return null;
  const tail = (n: number) => Array.from(b.subarray(Math.max(0, b.byteLength - n)));
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    // The last chunk must be IEND followed by its fixed CRC.
    const end = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
    return tail(8).every((v, i) => v === end[i]) ? { mime: 'image/png', ext: 'png' } : null;
  }
  if (startsWith(b, [0xff, 0xd8, 0xff])) {
    // End-of-image marker, allowing a few bytes of padding after it.
    const t = tail(16);
    for (let i = t.length - 2; i >= 0; i--) if (t[i] === 0xff && t[i + 1] === 0xd9) return { mime: 'image/jpeg', ext: 'jpg' };
    return null;
  }
  if (startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)) {
    const declared = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(4, true) + 8;
    return declared === b.byteLength ? { mime: 'image/webp', ext: 'webp' } : null;
  }
  return null;
}

/** Reads a request body but stops (413) as soon as it grows past `max` bytes, so a huge upload never sits in memory. */
export async function readBodyLimited(req: Request, max: number): Promise<Uint8Array> {
  const tooBig = () => new HttpError(413, 'too_large', `ছবিটি অনেক বড়। সর্বোচ্চ ${Math.floor(max / 1024)} KB।`);
  const declared = Number(req.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) throw tooBig();
  if (!req.body) throw new HttpError(422, 'empty', 'ছবি পাওয়া যায়নি।');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw tooBig();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}
