// Usage: DATABASE_URL_UNPOOLED=postgresql://... npm run migrate [-- --confirm-drop-student-data]
import { Pool } from '@neondatabase/serverless';
import { fileURLToPath } from 'node:url';
import { migrate } from '../src/migrate.js';
import type { PoolLike } from '../src/db.js';

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL_UNPOOLED to the DIRECT (non-pooled) Neon connection string.');
  process.exit(1);
}
if (!process.env.DATABASE_URL_UNPOOLED && /-pooler\./.test(url)) {
  console.error('DATABASE_URL points at the pooled host. Use the direct connection string (no "-pooler") in DATABASE_URL_UNPOOLED.');
  process.exit(1);
}
const confirmDropStudentData = process.argv.includes('--confirm-drop-student-data');
const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 15000 });
try {
  const applied = await migrate(pool as unknown as PoolLike, fileURLToPath(new URL('../migrations', import.meta.url)), console.log, { confirmDropStudentData });
  console.log(applied.length ? `Done. Applied ${applied.length} migration(s).` : 'Database is already up to date.');
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
