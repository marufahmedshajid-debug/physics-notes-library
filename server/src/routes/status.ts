/**
 * Admin system-status page: what this app can measure itself, plus honest pointers for what it cannot.
 *
 * Measured here: database reachability and latency, database size, number of PDFs and administrators, and the storage
 * the app has recorded for its own uploads. NOT available to the app (no provider API is called): Neon compute
 * hours and network transfer, Tigris request counts and billed storage, Vercel usage. Those are listed under
 * `manualChecks` with the dashboard to open.
 */
import { first } from '../db.js';
import { json, type Router } from '../lib/http.js';
import { usedStorageBytes } from '../services/files.js';
import { captchaInfo } from '../services/guard.js';

const WARN = 0.7;
const CRITICAL = 0.9;

export interface Warning {
  level: 'warning' | 'critical';
  code: string;
  message: string;
}

export function thresholdWarning(code: string, label: string, used: number, limit: number): Warning | null {
  if (!(limit > 0)) return null;
  const ratio = used / limit;
  const pct = Math.round(ratio * 100);
  if (ratio >= CRITICAL) return { level: 'critical', code, message: `${label}: ${pct}% ব্যবহৃত। সীমার খুব কাছাকাছি।` };
  if (ratio >= WARN) return { level: 'warning', code, message: `${label}: ${pct}% ব্যবহৃত।` };
  return null;
}

export function statusRoutes(r: Router) {
  r.add('GET', '/api/admin/status', 'admin', async (c) => {
    const t0 = Date.now();
    let connected = true;
    let dbBytes = 0;
    let dbError: string | null = null;
    let counts = { admins: 0, pdfs: 0, published: 0, pending: 0 };
    try {
      const row = await first<{ bytes: number }>(c.db, 'SELECT pg_database_size(current_database())::float8 AS bytes');
      dbBytes = row?.bytes ?? 0;
      counts = (await first<typeof counts>(c.db,
        `SELECT (SELECT COUNT(*)::int FROM admins WHERE NOT disabled) AS admins,
                (SELECT COUNT(*)::int FROM notes WHERE storage_key IS NOT NULL) AS pdfs,
                (SELECT COUNT(*)::int FROM notes WHERE status = 'published') AS published,
                (SELECT COUNT(*)::int FROM notes WHERE status = 'pending') AS pending`)) ?? counts;
    } catch (err) {
      connected = false;
      dbError = (err as Error).message.slice(0, 200);
    }
    const latencyMs = Date.now() - t0;
    const storageBytes = connected ? await usedStorageBytes(c.db) : 0;

    const warnings = [
      thresholdWarning('neon_storage', 'Neon ডাটাবেস স্টোরেজ', dbBytes, c.cfg.neonStorageLimitBytes),
      thresholdWarning('tigris_storage', 'Tigris PDF স্টোরেজ (অ্যাপের হিসাব)', storageBytes, c.cfg.tigrisStorageLimitBytes),
    ].filter((w): w is Warning => w !== null);
    if (!connected) warnings.unshift({ level: 'critical', code: 'db_down', message: 'ডাটাবেসের সাথে সংযোগ হয়নি।' });

    const captcha = captchaInfo(c.cfg);
    if (captcha.mode === 'unavailable') warnings.push({ level: 'critical', code: 'captcha_missing', message: 'Turnstile কী বসানো হয়নি, তাই রিপোর্ট, অনুরোধ, পরামর্শ ও ভোট বন্ধ আছে। docs/DEPLOYMENT.md দেখুন।' });
    return json({
      captcha: captcha.mode,
      database: { connected, latencyMs, sizeBytes: dbBytes, limitBytes: c.cfg.neonStorageLimitBytes, limitIsAppSetting: true, error: dbError },
      storage: { recordedBytes: storageBytes, limitBytes: c.cfg.tigrisStorageLimitBytes, limitIsAppSetting: true, note: 'অ্যাপে রেকর্ড করা ফাইলের আকারের যোগফল। Tigris-এর নিজস্ব হিসাব নয়।' },
      counts,
      deployment: {
        platform: process.env.VERCEL ? 'vercel' : 'other',
        environment: process.env.VERCEL_ENV ?? null,
        region: process.env.VERCEL_REGION ?? null,
        commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
        note: 'এই তথ্য Vercel-এর সিস্টেম এনভায়রনমেন্ট ভ্যারিয়েবল থেকে আসে; ডিপ্লয়মেন্টের অবস্থা Vercel API থেকে নেওয়া হয় না।',
      },
      warnings,
      providerMetrics: null,
      manualChecks: [
        { provider: 'Neon', what: 'Compute hours (CU-hours), network transfer, storage', url: 'https://console.neon.tech' },
        { provider: 'Tigris', what: 'Stored bytes, request counts (PUT/LIST vs GET), billing page', url: 'https://console.storage.dev' },
        { provider: 'Vercel', what: 'Function invocations, bandwidth, deployment status', url: 'https://vercel.com/dashboard' },
      ],
    });
  });
}
