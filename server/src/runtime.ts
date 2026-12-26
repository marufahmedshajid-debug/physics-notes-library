/** Builds the production dependencies once per function instance. */
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createDb } from './db.js';
import { createNeonPool } from './db/neon.js';
import type { Deps } from './deps.js';
import { json } from './lib/http.js';
import { TigrisStorage } from './storage/tigris.js';

let cached: Promise<(req: Request) => Promise<Response>> | undefined;

async function build() {
  const cfg = loadConfig(process.env);
  const pool = createNeonPool(cfg);
  const db = createDb(pool);
  const storage = new TigrisStorage(cfg.tigris);
  const deps: Deps = { cfg, db, storage, clock: () => Date.now(), fetch: globalThis.fetch.bind(globalThis) };
  return createApp(deps);
}

export async function handleRequest(req: Request): Promise<Response> {
  try {
    cached ??= build();
    return await (await cached)(req);
  } catch (err) {
    cached = undefined; // retry the setup on the next request
    if (err instanceof ConfigError) {
      console.error('Server is not configured:', err.message); // names only, never values
      return json({ error: { code: 'not_configured', message: 'সার্ভার এখনো ঠিকভাবে সেটআপ করা হয়নি।' } }, 503);
    }
    console.error('Startup failure', err);
    return json({ error: { code: 'internal', message: 'সার্ভারে সমস্যা হয়েছে। একটু পরে আবার চেষ্টা করুন।' } }, 500);
  }
}
