#!/usr/bin/env node
/**
 * Read-only concurrency test of the PUBLIC pages: browsing, search and note details.
 * Reading a PDF streams the file through the API, so it is not part of this gentle test.
 *
 *   node scripts/load-test.mjs http://localhost:5173
 *   node scripts/load-test.mjs https://your-project.vercel.app --levels 5,10 --seconds 15
 *
 * It needs at least one published note. Against a deployed site every request counts towards
 * your Vercel and Neon free-tier quotas (and wakes the database), so keep the levels and duration small there.
 */
const args = process.argv.slice(2);
const base = (args[0] ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('Usage: node scripts/load-test.mjs <base-url> [--levels 5,10,25,50] [--seconds 30]');
  process.exit(2);
}
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const levels = opt('--levels', '5,10,25,50').split(',').map(Number);
const seconds = Number(opt('--seconds', '30'));

const getJson = async (path) => {
  const res = await fetch(base + path);
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
};
const taxonomy = await getJson('/api/taxonomy');
const home = await getJson('/api/home');
let notes = home.recent;
if (!notes.length) {
  console.error('No published notes found. Publish at least one note first.');
  process.exit(2);
}
for (const c of taxonomy.chapters.slice(0, 40)) {
  notes = notes.concat((await getJson(`/api/chapters/${c.id}`)).notes.items);
  if (notes.length >= 300) break;
}
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const words = [...new Set(notes.flatMap((n) => `${n.question_title} ${n.topic}`.split(/\s+/)).filter((w) => w.length > 2))];

const actions = [
  { kind: 'api', weight: 15, path: () => '/api/home' },
  { kind: 'api', weight: 8, path: () => `/api/years/${pick(taxonomy.years).id}` },
  { kind: 'api', weight: 8, path: () => (taxonomy.subjects.length ? `/api/subjects/${pick(taxonomy.subjects).id}` : '/api/home') },
  { kind: 'api', weight: 9, path: () => (taxonomy.chapters.length ? `/api/chapters/${pick(taxonomy.chapters).id}` : '/api/home') },
  { kind: 'search', weight: 25, path: () => `/api/search?q=${encodeURIComponent(pick(words) ?? 'physics')}` },
  { kind: 'api', weight: 20, path: () => `/api/notes/${pick(notes).id}` },
];
const total = actions.reduce((s, a) => s + a.weight, 0);
const choose = () => {
  let r = Math.random() * total;
  return actions.find((a) => (r -= a.weight) < 0) ?? actions[0];
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (sorted, p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]) : 0);

async function run(users) {
  const times = { api: [], search: [] };
  const failures = {};
  let bytes = 0;
  const end = Date.now() + seconds * 1000;
  async function user() {
    await sleep(Math.random() * 1000);
    while (Date.now() < end) {
      const a = choose();
      const t0 = performance.now();
      try {
        const res = await fetch(base + a.path(), { signal: AbortSignal.timeout(30_000) });
        const body = await res.arrayBuffer();
        bytes += body.byteLength;
        if (res.ok) times[a.kind].push(performance.now() - t0);
        else failures[`HTTP ${res.status}`] = (failures[`HTTP ${res.status}`] ?? 0) + 1;
      } catch (err) {
        const key = err.name === 'TimeoutError' ? 'timeout' : `network (${err.cause?.code ?? err.name})`;
        failures[key] = (failures[key] ?? 0) + 1;
      }
      await sleep(500 + Math.random() * 1000); // think time: a person reads before the next click
    }
  }
  await Promise.all(Array.from({ length: users }, user));
  for (const list of Object.values(times)) list.sort((x, y) => x - y);
  const ok = times.api.length + times.search.length;
  const failed = Object.values(failures).reduce((s, n) => s + n, 0);
  const cell = (list) => (list.length ? `${pct(list, 50)} / ${pct(list, 95)} ms` : 'n/a');
  console.log(`| ${users} | ${ok + failed} | ${failed} | ${cell(times.api)} | ${cell(times.search)} | ${Math.round(bytes / 1048576)} MB |`);
  if (failed) console.log(`  failures at ${users} users:`, failures);
}

console.log(`Target ${base}, ${seconds}s per level, ${notes.length} notes sampled\n`);
console.log('| Users | Requests | Failed | Browse p50 / p95 | Search p50 / p95 | Transferred |');
console.log('|--:|--:|--:|--:|--:|--:|');
for (const n of levels) await run(n);
