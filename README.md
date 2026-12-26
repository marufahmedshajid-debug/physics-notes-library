# Physics Notes Library: Public Reader (Vercel + Neon + Tigris)

An online library of Physics PDF notes for National University (Bangladesh) students, 1st to 4th year.

**Students: no registration, no login, no PDF download, free public reading.
Admin: secure login and full administrative control.**

Anyone can browse Home, Year, Subject, Chapter, Question and read the published PDF inside the website. There is no
Download or Print button, no student account of any kind, and no address from which the original PDF can be fetched.
Only the administrator uploads, reviews and publishes PDFs.

Nothing in this package has been deployed. Deploy only when you decide to (see `docs/DEPLOYMENT.md`).
Read `docs/STATUS.md` first: it says what was run and what was not.

## What this version is (3.0.0)

It is the earlier Vercel version (with student accounts and downloads) changed in place. The library, the approval workflow, the admin area,
backup and restore, the audit log and the status page are kept. What was removed and what changed is listed in
`docs/REMOVED-AND-MODIFIED.md`. How an existing database is upgraded is in `docs/MIGRATION.md`.

## The stack

| Part | Service | Notes |
|---|---|---|
| Website and API | Vercel Hobby | Static site plus one serverless function (`api/index.ts`) |
| Database | Neon PostgreSQL, Free plan | The compute sleeps by itself after 5 minutes and wakes on the next request. No keep-alive jobs |
| PDF files and report screenshots | Tigris object storage, private bucket | No public URL exists. Only the server reads the files |
| Spam check on public forms | Cloudflare Turnstile (free) | Required in production: without its two keys the public forms stay closed |
| Administrator sign-in | The project's own small module (scrypt passwords, database sessions) | No student authentication library. Better Auth was removed |

## How reading works

1. The page asks `POST /api/notes/:id/viewer`. The server checks that the note is **Published** and returns a short-lived link of the form `/api/pdf/<token>`.
2. The viewer (PDF.js) reads the file piece by piece with HTTP Range requests. The server checks the note is still published on **every** piece,
   fetches that piece from the private bucket with its own credentials, and returns it as `206 Partial Content`. A request without `Range` is refused (416),
   a piece is never larger than `PDF_MAX_RANGE_KB` (1 MB by default), and a link opened as a page (address bar, link, iframe) is refused.
3. The browser never receives a storage address, a signed storage URL or a file name. Unpublishing a note stops reading at once, even for a link that has not expired.

**This is a speed bump, not copy protection.** Anyone who can see a page can take a screenshot, and a determined person can script the Range requests.
The site does not claim otherwise. See `docs/SECURITY-TESTING.md`, section 5.

## What the site does

- Browse and search (Physics only). One question is one PDF.
- Embedded viewer: page navigation, zoom in and out, fit to width, fit to page, fullscreen, phone and desktop. Message near the viewer: "Read your Physics Notes online. PDF downloads are not available."
- Public, no account, spam-protected: **Report a Mistake** (optional text, optional screenshot), **note requests**, **suggestion box**, **anonymous voting** on requests, **copyright removal requests**.
- Admin area: upload, edit details, replace the PDF, approve and publish, unpublish, reject, remove, delete, reports (with screenshots), requests and suggestions, removal requests, audit log, system status.
- Every upload starts as Pending. Nothing becomes visible until the admin publishes it.

## Where things are

```
api/index.ts            the one Vercel function (all /api/* requests)
server/src/             the API: routes, admin sign-in, database, storage, services
server/migrations/      PostgreSQL migrations (0001 and 0002 as before, 0003 public reader, 0004 drops student tables)
server/scripts/         migrate, admin (accounts) and backup commands
server/test/            112 automated tests
frontend/               the website (Vite, React, Tailwind, PDF.js)
vercel.json             build settings, rewrites, security headers
.env.example            every setting, secrets left empty
docs/                   guides and reports
```

## Quick start on your own computer

You need Node 22 and the three accounts below (all start without a payment card according to each provider's own pages; check again when you sign up).

```
cp .env.example .env          # fill in the Neon, Tigris, APP_SECRET and Turnstile values; set ENVIRONMENT=development locally
npm run install:all
npm run migrate               # creates or upgrades the tables in Neon
npm run admin -- create you@example.com "Your Name"     # the first administrator (asks for a password)
npx vercel dev                # runs the site and the API together (Vercel account needed)
```

`npm run dev:web` starts only the website with hot reload and forwards `/api` to `http://127.0.0.1:3000`.

## Commands

| Command | What it does |
|---|---|
| `bash server/test/test-postgres.sh start` | Starts a throwaway local PostgreSQL for the tests (needs the PostgreSQL 16 programs; stop it with `stop`) |
| `npm test` | Runs the 112 backend tests against that local database. It never touches Neon or Tigris |
| `npm run typecheck` | Type-checks the API and the website |
| `npm run migrate` | Applies new migrations (`DATABASE_URL_UNPOOLED`). Upgrading a database that holds student accounts needs `-- --confirm-drop-student-data`; see `docs/MIGRATION.md` |
| `npm run admin -- list / create / password / disable / enable` | Administrator accounts (see `docs/ADMIN-AUTH.md`) |
| `npm run backup:db` / `backup:metadata` / `backup:files` / `restore:files` | See `docs/BACKUP-RESTORE.md` |
| `npm run load-test -- <url>` | Gentle read-only load test of the public pages |

## Guides

1. `docs/DEPLOYMENT.md` Vercel deployment, step by step, with the post-deployment checks
2. `docs/ENVIRONMENT.md` every environment variable
3. `docs/NEON-SETUP.md` database setup, sleep and wake-up behaviour
4. `docs/TIGRIS-SETUP.md` private bucket, keys, upload settings
5. `docs/ADMIN-AUTH.md` administrator accounts and sessions
6. `docs/BACKUP-RESTORE.md` backups, restores, rollback
7. `docs/MIGRATION.md` upgrading an existing database safely
8. `docs/REMOVED-AND-MODIFIED.md` what was removed and what changed
9. `docs/SECURITY-TESTING.md` what was tested, how, with passed and failed counts, and the limits
10. `docs/FREE-TIER-LIMITATIONS.md` free-plan limits, including what reading PDFs through the API uses
11. `docs/STATUS.md` what is done, what is unverified, what is left for you

## Read this before you rely on it

The tests ran against a real local PostgreSQL, a fake S3 server and a real Chrome, but the real Neon, Tigris, Cloudflare Turnstile and Vercel were not
reachable from the build environment, and `npm install` and the real `vite build` could not be run there. `docs/STATUS.md` lists exactly what that means.
Run the checks in `docs/DEPLOYMENT.md` section 9 after your first deployment.

Free plans change. No provider promises these limits for ever. `docs/FREE-TIER-LIMITATIONS.md` has the figures read from the providers' own pages, with links to check them again.
