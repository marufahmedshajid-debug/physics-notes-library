/**
 * All configuration comes from environment variables (Vercel project settings). Nothing in this file
 * or anywhere in the frontend contains a secret. See .env.example for the full list.
 */

export class ConfigError extends Error {
  constructor(public missing: string[]) {
    super(`Missing or invalid environment variables: ${missing.join(', ')}`);
  }
}

export interface Config {
  environment: 'production' | 'development' | 'test';
  databaseUrl: string;
  /** Public address of the site, no trailing slash. */
  baseUrl: string;
  /** Key for every HMAC in the app (viewer links, upload links, anonymous voter ids, IP hashes). Never leaves the server. */
  appSecret: string;
  trustedOrigins: string[];
  tigris: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    urlStyle: 'virtual' | 'path';
  };
  /** How long the browser may use one PDF reading link, in seconds. The viewer asks for a new one when it expires. */
  viewTokenTtl: number;
  /** Largest number of bytes one PDF response carries. The viewer reads a PDF in pieces of this size. */
  maxRangeBytes: number;
  /** How long an admin's upload link to Tigris lives, in seconds. */
  uploadUrlTtl: number;
  adminSessionDays: number;
  maxPdfBytes: number;
  /** Largest file the API can relay when the browser cannot upload straight to storage (Vercel request-body limit). */
  relayMaxBytes: number;
  /** Largest screenshot a visitor may attach to a mistake report. */
  reportImageMaxBytes: number;
  /** Ceiling on screenshots accepted per day across the whole site (storage and abuse protection). */
  reportImagesPerDay: number;
  /** App-side ceilings used for refusing uploads and for status-page warnings. They are NOT read from the providers. */
  tigrisStorageLimitBytes: number;
  neonStorageLimitBytes: number;
  turnstile: { siteKey: string; secretKey: string } | null;
  contactEmail: string;
  db: { max: number; idleMs: number; connectTimeoutMs: number };
}

type Env = Record<string, string | undefined>;
const MB = 1024 * 1024;

function int(env: Env, name: string, def: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new ConfigError([`${name} (expected ${min}..${max})`]);
  return Math.floor(n);
}

export function loadConfig(env: Env): Config {
  const missing: string[] = [];
  const need = (name: string, ...legacy: string[]): string => {
    const v = [name, ...legacy].map((n) => env[n]?.trim()).find(Boolean);
    if (!v) missing.push(name);
    return v ?? '';
  };

  const environment = env.ENVIRONMENT === 'development' || env.ENVIRONMENT === 'test' ? env.ENVIRONMENT : 'production';
  const databaseUrl = need('DATABASE_URL');
  // SITE_URL and APP_SECRET replace BETTER_AUTH_URL and BETTER_AUTH_SECRET; the old names still work so an existing project keeps running.
  const baseUrl = need('SITE_URL', 'BETTER_AUTH_URL').replace(/\/+$/, '');
  const appSecret = need('APP_SECRET', 'BETTER_AUTH_SECRET');
  if (appSecret && appSecret.length < 32) missing.push('APP_SECRET (at least 32 characters)');
  if (baseUrl && !/^https?:\/\/[^/]+$/.test(baseUrl)) missing.push('SITE_URL (must look like https://your-site.vercel.app, no path)');
  if (environment === 'production' && baseUrl && !baseUrl.startsWith('https://')) missing.push('SITE_URL (must be https in production)');

  const bucket = need('TIGRIS_BUCKET');
  const accessKeyId = need('TIGRIS_ACCESS_KEY_ID');
  const secretAccessKey = need('TIGRIS_SECRET_ACCESS_KEY');
  if (missing.length) throw new ConfigError(missing);

  const style = env.TIGRIS_URL_STYLE === 'path' ? 'path' : 'virtual';
  const turnstile = env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY ? { siteKey: env.TURNSTILE_SITE_KEY, secretKey: env.TURNSTILE_SECRET_KEY } : null;

  return {
    environment,
    databaseUrl,
    baseUrl,
    appSecret,
    trustedOrigins: [baseUrl, ...(env.TRUSTED_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)],
    tigris: {
      endpoint: (env.TIGRIS_ENDPOINT?.trim() || 'https://t3.storage.dev').replace(/\/+$/, ''),
      region: env.TIGRIS_REGION?.trim() || 'auto',
      bucket,
      accessKeyId,
      secretAccessKey,
      urlStyle: style,
    },
    viewTokenTtl: int(env, 'VIEW_TOKEN_TTL_SECONDS', 900, 120, 3600),
    maxRangeBytes: int(env, 'PDF_MAX_RANGE_KB', 1024, 64, 4096) * 1024,
    uploadUrlTtl: int(env, 'UPLOAD_URL_TTL_SECONDS', 600, 120, 1800),
    adminSessionDays: int(env, 'ADMIN_SESSION_DAYS', 7, 1, 30),
    maxPdfBytes: int(env, 'MAX_PDF_MB', 25, 1, 200) * MB,
    // Vercel caps a function's request body at 4.5 MB; its public-beta opt-in raises that to 20 MiB (Node.js runtime).
    relayMaxBytes: env.VERCEL_SUPPORT_LARGE_REQUEST_BODY === '1' ? 19_500_000 : 4_400_000,
    reportImageMaxBytes: int(env, 'REPORT_IMAGE_MAX_KB', 2048, 100, 4000) * 1024,
    reportImagesPerDay: int(env, 'REPORT_IMAGES_PER_DAY', 200, 1, 100_000),
    tigrisStorageLimitBytes: int(env, 'TIGRIS_STORAGE_LIMIT_MB', 4500, 100, 1_000_000) * MB,
    neonStorageLimitBytes: int(env, 'NEON_STORAGE_LIMIT_MB', 512, 100, 1_000_000) * MB,
    turnstile,
    contactEmail: env.CONTACT_EMAIL?.trim() ?? '',
    db: {
      max: int(env, 'DB_POOL_MAX', 3, 1, 10),
      idleMs: int(env, 'DB_IDLE_MS', 10_000, 1000, 600_000),
      connectTimeoutMs: int(env, 'DB_CONNECT_TIMEOUT_MS', 7000, 1000, 15_000),
    },
  };
}
