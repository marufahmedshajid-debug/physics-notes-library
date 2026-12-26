/**
 * Administrator accounts are managed from the command line, never from the website: there is no registration page and
 * no "forgot password" e-mail, so nobody can create or take over an account through the public site.
 *
 * Usage (DATABASE_URL_UNPOOLED = the direct Neon connection string):
 *   npm run admin -- list
 *   npm run admin -- create <email> "<name>"      asks for the password (typed text is hidden); or pipe it on stdin
 *   npm run admin -- password <email>             sets a new password and signs that administrator out everywhere
 *   npm run admin -- disable <email>              the account can no longer sign in; open sessions end at once
 *   npm run admin -- enable <email>
 */
import { Pool } from '@neondatabase/serverless';
import { createInterface } from 'node:readline';
import { createDb } from '../src/db.js';
import type { PoolLike } from '../src/db.js';
import { createAdmin, listAdmins, setAdminDisabled, setAdminPassword } from '../src/auth/admin.js';

const [command, emailArg, nameArg] = process.argv.slice(2);
const die = (m: string): never => { console.error(m); process.exit(1); };
const usage = () => die('Usage: npm run admin -- list | create <email> "<name>" | password <email> | disable <email> | enable <email>');

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) die('Set DATABASE_URL_UNPOOLED to the DIRECT (non-pooled) Neon connection string.');

/** Reads a password without echoing it when attached to a terminal; otherwise takes the first line of stdin. */
async function askPassword(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin });
    for await (const line of rl) { rl.close(); return line; }
    return die('No password was given on stdin.');
  }
  return new Promise<string>((resolve) => {
    process.stdout.write(prompt);
    let value = '';
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(value);
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 15000 });
const db = createDb(pool as unknown as PoolLike);
const now = () => Math.floor(Date.now() / 1000);
try {
  if (command === 'list') {
    const rows = await listAdmins(db);
    if (!rows.length) console.log('There are no administrators yet. Create one with: npm run admin -- create <email> "<name>"');
    for (const a of rows) console.log(`${a.email}\t${a.name}\t${a.disabled ? 'disabled' : 'active'}\t${a.has_password ? 'password set' : 'NO PASSWORD (run: npm run admin -- password <email>)'}\tlast sign-in: ${a.last_login_at ?? 'never'}`);
  } else if (command === 'create') {
    if (!emailArg || !nameArg) usage();
    const password = await askPassword('Password (at least 12 characters): ');
    const a = await createAdmin(db, { email: emailArg!, name: nameArg!, password }, now());
    console.log(`Created administrator ${a.email}.`);
  } else if (command === 'password') {
    if (!emailArg) usage();
    const password = await askPassword('New password (at least 12 characters): ');
    console.log((await setAdminPassword(db, emailArg!, password, now())) ? 'Password changed. That administrator was signed out everywhere.' : die('No administrator with that e-mail.'));
  } else if (command === 'disable' || command === 'enable') {
    if (!emailArg) usage();
    console.log((await setAdminDisabled(db, emailArg!, command === 'disable')) ? `Administrator ${command}d.` : die('No administrator with that e-mail.'));
  } else {
    usage();
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
