/**
 * Static checks on the source tree: no Supabase, no paid or surprise services, no secrets in the browser code.
 * These read files only; they do not need a database.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ConfigError, loadConfig } from '../src/config.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p: string) => readFileSync(root + p, 'utf8');
const list = (dirs: string[], exts: string[]) =>
  execFileSync('find', [...dirs, '-type', 'f', '(', ...exts.flatMap((e, i) => (i ? ['-o', '-name', `*${e}`] : ['-name', `*${e}`])), ')', '-not', '-path', '*/node_modules/*', '-not', '-path', '*/public/pdfjs/*'], { cwd: root, encoding: 'utf8' })
    .trim().split('\n').filter(Boolean);

const CODE = list(['server', 'api', 'frontend/src', 'scripts'], ['.ts', '.tsx', '.mjs', '.sql', '.json', '.html']);
const CONFIG_FILES = ['package.json', 'frontend/package.json', 'vercel.json', '.env.example', 'frontend/index.html', '.gitignore'];

describe('no Supabase dependency', () => {
  test('no code, config or migration mentions Supabase', () => {
    for (const f of [...CODE, ...CONFIG_FILES].filter((x) => x !== 'server/test/policy.test.ts')) {
      assert.doesNotMatch(read(f), /supabase/i, f);
    }
  });
  test('no Supabase packages or client libraries are installed or declared', () => {
    for (const f of ['package.json', 'frontend/package.json']) {
      const p = JSON.parse(read(f));
      const names = Object.keys({ ...p.dependencies, ...p.devDependencies });
      assert.deepEqual(names.filter((n) => /supabase|gotrue|postgrest/i.test(n)), [], f);
    }
  });
});

describe('no paid service is required for the first deployment', () => {
  test('runtime dependencies are exactly the free-tier stack', () => {
    const api = JSON.parse(read('package.json'));
    assert.deepEqual(Object.keys(api.dependencies).sort(), ['@neondatabase/serverless', 'zod'], 'no authentication library: administrators use the built-in scrypt + session code');
    const web = JSON.parse(read('frontend/package.json'));
    assert.deepEqual(Object.keys(web.dependencies).sort(), ['lucide-react', 'pdfjs-dist', 'react', 'react-dom']);
  });

  test('the only hosts the server code can call are Tigris, Neon (via the driver) and Cloudflare Turnstile', () => {
    // Hosts the server may CALL, and hosts that only appear as links (dashboards shown to the admin, documentation comments).
    const allowed = new Set(['t3.storage.dev', 'iam.storage.dev', 'challenges.cloudflare.com', 'console.neon.tech', 'console.storage.dev', 'vercel.com']);
    const found = new Set<string>();
    for (const f of list(['server/src', 'api'], ['.ts'])) {
      for (const m of read(f).matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) found.add(m[1]!.toLowerCase());
    }
    const unexpected = [...found].filter((h) => !allowed.has(h) && !/^(example\.com|notes\.test|your-.*)$/.test(h));
    assert.deepEqual(unexpected, [], 'a new outside service was added; review whether it is free and optional');
  });

  test('the site boots with only the required variables (Turnstile is optional outside production)', () => {
    const cfg = loadConfig({
      DATABASE_URL: 'postgresql://user:pw@host-pooler.example/db', SITE_URL: 'https://notes.example.com',
      APP_SECRET: 'x'.repeat(40), TIGRIS_BUCKET: 'b', TIGRIS_ACCESS_KEY_ID: 'k', TIGRIS_SECRET_ACCESS_KEY: 's',
    });
    assert.equal(cfg.turnstile, null);
    assert.equal(cfg.viewTokenTtl, 900);
    assert.equal(cfg.maxRangeBytes, 1024 * 1024);
    assert.equal(cfg.uploadUrlTtl, 600);
    assert.equal(cfg.adminSessionDays, 7);
    assert.ok(!('email' in cfg) && !('pdfDelivery' in cfg) && !('signedUrlTtl' in cfg), 'no e-mail, no signed download links');
  });

  test('the old Better Auth variable names are still accepted so an existing project keeps running', () => {
    const cfg = loadConfig({
      DATABASE_URL: 'postgresql://user:pw@host-pooler.example/db', BETTER_AUTH_URL: 'https://notes.example.com',
      BETTER_AUTH_SECRET: 'y'.repeat(40), TIGRIS_BUCKET: 'b', TIGRIS_ACCESS_KEY_ID: 'k', TIGRIS_SECRET_ACCESS_KEY: 's',
    });
    assert.equal(cfg.baseUrl, 'https://notes.example.com');
    assert.equal(cfg.appSecret, 'y'.repeat(40));
  });

  test('every setting the code reads is documented in .env.example, and nothing removed is still listed', () => {
    const code = read('server/src/config.ts');
    const used = new Set<string>();
    for (const m of code.matchAll(/(?:env\.|need\(\s*'|int\(env,\s*')([A-Z][A-Z0-9_]{3,})/g)) used.add(m[1]!);
    const documented = new Set([...read('.env.example').matchAll(/^#?\s*([A-Z][A-Z0-9_]{3,})=/gm)].map((m) => m[1]!));
    const legacy = new Set(['BETTER_AUTH_URL', 'BETTER_AUTH_SECRET', 'DATABASE_URL_UNPOOLED']); // the first two are old names; the last is read by the command-line scripts only
    assert.deepEqual([...used].filter((n) => !documented.has(n)), [], 'read by the code but missing from .env.example');
    assert.deepEqual([...documented].filter((n) => !used.has(n) && !legacy.has(n)), [], 'listed in .env.example but never read');
    for (const gone of ['PDF_DELIVERY', 'SIGNED_URL_TTL_SECONDS', 'RESEND_API_KEY', 'EMAIL_FROM']) assert.ok(!documented.has(gone) && !used.has(gone), gone);
  });

  test('missing settings are reported by name only, never by value', () => {
    assert.throws(() => loadConfig({ DATABASE_URL: 'postgresql://user:topsecret@h/db' }), (e: unknown) => {
      assert.ok(e instanceof ConfigError);
      assert.doesNotMatch((e as Error).message, /topsecret/);
      assert.match((e as Error).message, /APP_SECRET/);
      return true;
    });
  });

  test('.env.example holds no values for secrets, only names and harmless defaults', () => {
    for (const line of read('.env.example').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (!m || /^\d+$/.test(m[2]!)) continue; // plain numbers (seconds, KB, MB) are harmless defaults
      if (/URL$|SECRET|KEY|TOKEN|PASSWORD/.test(m[1]!) && !['TIGRIS_ENDPOINT', 'TIGRIS_ACCESS_KEY_ID_HINT'].includes(m[1]!)) {
        assert.equal(m[2], '', `${m[1]} must be empty in the example file`);
      }
    }
  });

  test('vercel.json defines no cron jobs and no paid-plan features', () => {
    const v = JSON.parse(read('vercel.json'));
    assert.equal(v.crons, undefined);
    assert.ok(v.functions['api/index.ts'].maxDuration <= 30);
  });
});

describe('no secret reaches the browser', () => {
  const FRONT = list(['frontend/src', 'frontend/public'], ['.ts', '.tsx', '.html', '.css', '.svg', '.json']).concat(['frontend/index.html']);
  const SECRET_NAMES = /DATABASE_URL|APP_SECRET|BETTER_AUTH_SECRET|TIGRIS_(SECRET|ACCESS)|TURNSTILE_SECRET/;

  test('frontend code never names a server secret', () => {
    for (const f of FRONT) assert.doesNotMatch(read(f), SECRET_NAMES, f);
  });
  test('frontend code contains no connection strings or key-shaped values', () => {
    for (const f of FRONT) {
      const text = read(f);
      assert.doesNotMatch(text, /postgres(ql)?:\/\//i, f);
      assert.doesNotMatch(text, /\bAKIA[0-9A-Z]{16}\b/, f);
      assert.doesNotMatch(text, /\btsec_[A-Za-z0-9]{10,}/, f);
      assert.doesNotMatch(text, /\btid_[A-Za-z0-9_]{10,}/, f);
      assert.doesNotMatch(text, /\bre_[A-Za-z0-9]{20,}/, f);
      assert.doesNotMatch(text, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, f);
    }
  });
  test('the only build-time variables the frontend reads are VITE_ ones', () => {
    for (const f of FRONT) for (const m of read(f).matchAll(/import\.meta\.env\.([A-Z0-9_]+)/g)) assert.match(m[1]!, /^VITE_/, f);
  });
  test('no frontend code keeps a session in browser storage (the administrator\'s session is an HttpOnly cookie)', () => {
    for (const f of FRONT) assert.doesNotMatch(read(f), /localStorage|sessionStorage/, `${f}: the session must not be kept in browser storage`);
  });
  test('the browser gets Turnstile\'s PUBLIC site key from the API, never a secret', () => {
    const cfg = loadConfig({
      DATABASE_URL: 'postgresql://u:p@h/d', SITE_URL: 'https://n.example.com', APP_SECRET: 'x'.repeat(40),
      TIGRIS_BUCKET: 'b', TIGRIS_ACCESS_KEY_ID: 'k', TIGRIS_SECRET_ACCESS_KEY: 's', TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'sekret',
    });
    assert.equal(cfg.turnstile?.siteKey, 'site');
    const guard = read('server/src/services/guard.ts');
    assert.doesNotMatch(guard.slice(guard.indexOf('export function captchaInfo'), guard.indexOf('export async function verifyCaptcha')), /secretKey/);
    const route = read('server/src/routes/public.ts');
    assert.doesNotMatch(route.slice(route.indexOf("'/api/config'"), route.indexOf("'/api/years'")), /secretKey/);
  });
});

describe('students: no accounts, no downloads (source-level guarantees)', () => {
  const FRONT = list(['frontend/src'], ['.ts', '.tsx', '.css', '.html']);
  const SERVER = list(['server/src', 'api'], ['.ts']);
  const text = (files: string[]) => files.map((f) => [f, read(f)] as const);

  test('no authentication library or student-account code remains anywhere', () => {
    for (const [f, t] of [...text(FRONT), ...text(SERVER), ...CONFIG_FILES.filter((x) => x !== '.gitignore').map((f) => [f, read(f)] as const)]) {
      assert.doesNotMatch(t.replace(/BETTER_AUTH_(URL|SECRET)/g, ''), /better[-_ ]?auth/i, f);
    }
    for (const f of ['server/src/auth/better-auth.ts', 'server/src/auth/gateway.ts', 'server/src/auth/reset-mail.ts', 'server/src/routes/account.ts',
      'frontend/src/pages/AuthPages.tsx', 'frontend/src/pages/AccountPages.tsx', 'frontend/src/services/auth.ts', 'docs/BETTER-AUTH.md']) {
      assert.throws(() => read(f), /ENOENT/, `${f} must be gone`);
    }
  });

  test('no download or print control exists in the website code', () => {
    for (const [f, t] of text(FRONT)) {
      assert.doesNotMatch(t, /\bimport\b[^;]*\b(Download|DownloadCloud|FileDown|Printer|Save)\b[^;]*from 'lucide-react'/, `${f}: a download/print icon`);
      assert.doesNotMatch(t, /<a\b[^>]*\bdownload\b/, `${f}: <a download>`);
      assert.doesNotMatch(t, /\.download\s*=|\bsetAttribute\(\s*['"]download|window\.print|\.print\(\)|saveAs\(|showSaveFilePicker/, `${f}: a save/print call`);
      assert.doesNotMatch(t, /file-url|purpose=download|X-Amz|presign|\/stream\b/, `${f}: a storage or download endpoint`);
      assert.doesNotMatch(t, /enableDownload|downloadPdf|getData\(\)|saveDocument\(/, `${f}: a pdf.js function that returns the whole file`);
    }
  });

  test('the page title, description and meta tags never invite a download or a login', () => {
    const html = read('frontend/index.html');
    assert.doesNotMatch(html, /ডাউনলোড করুন|download|log ?in\b|sign ?in\b|register|লগইন করুন|নিবন্ধন করুন/i, 'frontend/index.html');
  });

  test('no student route, page or API call exists in the website code', () => {
    for (const [f, t] of text(FRONT)) {
      assert.doesNotMatch(t, /['"`]\/(login|register|signup|sign-in|sign-up|reset-password|forgot-password|profile|my-[a-z]+)['"`/?]/, `${f}: a student page`);
      assert.doesNotMatch(t, /\/api\/(auth|me)\b/, `${f}: a student endpoint`);
    }
  });

  test('the server declares no download endpoint, no signed read link and no per-student table', () => {
    for (const [f, t] of text(SERVER)) {
      assert.doesNotMatch(t, /presignGet|response-content-disposition|disposition: 'attachment'|content-disposition['"]?:\s*['"`]attachment|file-url|download_count/, f);
    }
    const migrations = list(['server/migrations'], ['.sql']).map((f) => read(f)).join('\n');
    assert.match(migrations, /DROP TABLE IF EXISTS "user"|DROP TABLE "user"/, 'a migration removes the student table');
  });

  test('the Content-Security-Policy forbids embedding objects and framing, and allows only Turnstile and Tigris uploads', () => {
    const csp = JSON.parse(read('vercel.json')).headers[0].headers.find((x: any) => x.key === 'Content-Security-Policy').value as string;
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com(;|$)/);
    assert.doesNotMatch(csp, /frame-src[^;]*(blob:|data:|\*|'self')/);
  });
});
