# Neon PostgreSQL setup (Free plan)

Figures below were read from Neon's own pages on 19 to 20 December 2026. Neon changes its plans from time to time, and
two of its own pages disagree on one number (storage, below). Treat this as a checklist to compare against the Plans page in your Neon console, not as a promise.

## 1. Create the project

1. Sign up at https://console.neon.tech. The Neon pages read for this guide say the Free plan needs no credit card. If the sign-up form asks for a card, stop and read `docs/FREE-TIER-LIMITATIONS.md`.
2. Create a project. Name it anything (for example `physics-notes`). Keep the default PostgreSQL version.
3. Region: choose an **AWS** region. Neon has said some Azure regions no longer accept new projects and that inactive Free projects in them can be deleted, so avoid Azure.
   - Simplest: AWS US East 1 (N. Virginia). It is next to Vercel's default function region (Washington, D.C.).
   - If you choose to run the Vercel functions in Singapore, pick the AWS Singapore region here too.
   - The region cannot be changed later. Moving means a new project plus a restore from backup (`docs/BACKUP-RESTORE.md`).
4. Keep the default database name and role. Do not enable anything that is marked paid.

## 2. Get the two connection strings

In the project dashboard press **Connect**. You need both:

| Setting in `.env` / Vercel | Which string | How to recognise it |
|---|---|---|
| `DATABASE_URL` | Pooled | The host contains `-pooler`. Used by the running website |
| `DATABASE_URL_UNPOOLED` | Direct | The same host without `-pooler`. Used only by `npm run migrate` and the backup commands |

Both must end with `sslmode=require`. Store them only in Vercel's environment variables and your private `.env`. They contain the database password.

Why two? The pooled string goes through PgBouncer in transaction mode, which is right for many short serverless requests. Migrations and `pg_dump` need
session features (advisory locks, long transactions) that the pooler does not provide, so they use the direct string. The migration command refuses a pooled address by mistake.

## 3. Create the tables

```
npm run migrate
```

Then open Neon's SQL Editor and run `SELECT count(*) FROM academic_years;`. It should return 4 (the four years are seeded).

## 4. How the free database sleeps and wakes (the 30-day requirement)

What Neon documents for the Free plan:

- The compute scales to zero after 5 minutes without queries. This cannot be disabled on Free.
- It resumes by itself on the next query, in a few hundred milliseconds according to Neon.
- Neon's pages say Free projects are not paused for inactivity, there is nothing to resume by hand, and no card is needed.
- Your data lives in storage, not in the compute, so a sleeping compute loses nothing.

What the website does about it, with no keep-alive:

- Nothing runs on a schedule. There are no cron jobs, timers or pings anywhere in the code (a test checks this).
- The first request after a long gap opens a new connection. If Neon is still starting, the connection is retried up to 3 times with short pauses (about 0.4 s and 1.2 s).
- If the last successful database use was more than 4 minutes ago, one tiny `SELECT 1` is sent as part of the real request to confirm the connection is alive before the real query runs. It only happens when a visitor is already waiting.
- A read-only query that fails because the connection died is repeated once. A write is never repeated automatically, so no duplicate vote, upload or report can result from a retry.
- If the database still cannot be reached, the visitor gets HTTP 503 with a short Bengali message and a `Retry-After: 5` header instead of a crash. The next request tries again.

What was and was not tested: a local PostgreSQL was refused, killed mid-connection and shut down for real and restarted, and the site recovered each time
(`server/test/resilience.test.ts`). Neon itself was never reachable from the build environment, so the real wake-up time is something you should measure once after deployment (section 6).

## 5. Free-plan limits that matter here

| Limit | Value read from Neon | What it means for this site |
|---|---|---|
| Compute | 100 CU-hours per project per month | A small database that is idle most of the day uses a small fraction of this. A very busy site, or a bot hitting the API all day, uses more |
| Storage | 1 GB per project on Neon's FAQ pages dated November and December 2026; 0.5 GB on two other Neon pages | Plan for the lower figure. The database holds text only (PDF files live in Tigris), so thousands of notes fit easily. The status page warns at 70% and 90% of `NEON_STORAGE_LIMIT_MB` (default 512) |
| Network transfer | 5 GB per project per month | API responses are small JSON |
| Branches | 10 per project | Not used |
| Instant restore | A 6-hour window on Free, per one Neon page | Not a backup. Take your own (`docs/BACKUP-RESTORE.md`) |

When the monthly compute or transfer allowance is used up, Neon says the compute is **suspended until the next billing period**; if storage runs out, writes are restricted. In that case the site shows the "database unavailable" message until the month turns over,
or until you upgrade (your choice, not automatic). Nothing in this project upgrades a plan.

Neon's Launch plan is pay-as-you-go. Do not add a card or upgrade unless you want that.

## 6. Check the wake-up yourself (10 minutes, once)

1. Open the site and load a few pages.
2. Wait about 6 minutes without touching the site. In the Neon console, Monitoring (or the compute status shown on the project page), the compute should show as idle or suspended.
3. Open the site's home page and time it. The first load should be slower than the next ones, then normal.
4. Repeat after a few hours if you like. After 30 days the behaviour is the same, because the sleep and wake cycle is the same every time. No manual resume exists and none is needed.

## 7. Safety rules for the database

- Never run `DROP`, `TRUNCATE` or `DELETE` without a backup. Take one first (`npm run backup:db`).
- Never edit an applied migration file. Add a new numbered file.
- Rotate the database password in Neon if a connection string leaks, then update both variables in Vercel and redeploy.
