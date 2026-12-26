// Copies the fonts, character maps and image decoders pdf.js loads at runtime
// (scanned PDFs often need the JBIG2 / JPEG 2000 decoders in wasm/) into public/.
import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const out = fileURLToPath(new URL('../public/pdfjs/', import.meta.url));
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(join(src, dir), join(out, dir), { recursive: true });
}
console.log('pdf.js assets copied to public/pdfjs/');
