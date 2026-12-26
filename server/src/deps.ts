import type { Config } from './config.js';
import type { Db } from './db.js';
import type { Storage } from './storage/types.js';

/** Everything a request handler may touch. Tests build one with local stand-ins; production builds it in runtime.ts. */
export interface Deps {
  cfg: Config;
  db: Db;
  storage: Storage;
  /** Milliseconds since the epoch. Injectable so expiry can be tested without waiting. */
  clock: () => number;
  /** Provider call used for the Turnstile check; injectable for tests. */
  fetch: typeof fetch;
}
