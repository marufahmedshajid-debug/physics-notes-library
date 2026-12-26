import { Pool } from '@neondatabase/serverless';
import type { Config } from '../config.js';
import type { PoolLike } from '../db.js';

/**
 * Neon's serverless driver Pool: node-postgres compatible, connects over WebSockets.
 * Use the POOLED connection string (host contains "-pooler") for DATABASE_URL.
 * Node 22+ (pinned in package.json) has a global WebSocket, so the `ws` package is not needed.
 */
export function createNeonPool(cfg: Config): PoolLike {
  const pool = new Pool({
    connectionString: cfg.databaseUrl,
    max: cfg.db.max,
    idleTimeoutMillis: cfg.db.idleMs,
    connectionTimeoutMillis: cfg.db.connectTimeoutMs,
  });
  // An idle connection can be dropped when the compute suspends; without a listener this would crash the process.
  pool.on('error', (err: Error) => console.error('Idle database connection error:', err.message));
  return pool as unknown as PoolLike;
}
