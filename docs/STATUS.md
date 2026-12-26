# Project status: done, tested, unverified, and left for you

Written 25 December 2026. When another document disagrees with this one, check this one first.

## In one paragraph

Version 3.0.0 changes the earlier Vercel version (Neon, Tigris) into a **public reader**: students have no registration, no login and no PDF download, and read published notes free in an embedded viewer; administrators keep a separate secure login and full control.
Everything in the update prompt is implemented in code. 112 server tests pass against a real local PostgreSQL, and a real Chrome passed a 39-step run against this project's API on stand-ins.
**Nothing has been deployed or published, and nothing was tested on the live services** (Vercel, Neon, Tigris, Cloudflare Turnstile): the build environment had no network access to them.

## What changed in one line each

- Removed: Better Auth, student registration, login, Google login, password reset, e-mail, profile and "my" pages, student tables, every Download control and route, download counters. Full list: `docs/REMOVED-AND-MODIFIED.md`.
- Added: the administrator's own sign-in (`docs/ADMIN-AUTH.md`), piece-by-piece PDF reading with no storage address, PDF.js viewer, Turnstile-protected public forms with screenshot reports, anonymous voting, migrations `0003` and `0004`.
- Kept: the library structure, approval workflow, admin tools, backup and restore, audit log, status page, and the free-tier stack.

## Implemented

| Requirement of the update prompt | Where |
|---|---|
| Public site, no student authentication anywhere | `frontend/src/`, `server/src/routes/public.ts` |
| Backend and storage-level removal of downloads (not just hidden buttons) | `server/src/routes/files.ts`, `server/src/services/pdf-delivery.ts`; there is no download route and the bucket is private |
| Viewer: page navigation, zoom, fit width, fit page, fullscreen, mobile and desktop, no Download or Print control, the required message | `frontend/src/components/PdfViewer.tsx` |
| Secure streaming with Range support, published notes only, rate limits | `server/src/routes/files.ts`, `server/src/services/guard.ts` |
| Admin authentication kept, separate mechanism | `server/src/auth/`, `server/src/routes/admin-auth.ts` |
| Report a Mistake with screenshot, Turnstile, rate limit, spam protection | `server/src/routes/community.ts`, `frontend/src/components/ReportForm.tsx` |
| Note requests, suggestions, anonymous voting with duplicate prevention | `server/src/routes/community.ts`, `frontend/src/pages/RequestsPage.tsx` |
| Safe migrations; nothing important deleted without confirmation | `server/migrations/0003_public_reader.sql`, `0004_drop_student_accounts.sql`, `docs/MIGRATION.md` |
| Backup and restore including screenshots | `server/src/backup.ts`, `docs/BACKUP-RESTORE.md` |
| Documentation, environment variables, deployment | `README.md`, `docs/` |

## Tested (`docs/SECURITY-TESTING.md` lists every check and every stand-in)

- Server type check: 0 errors.
- 112 of 112 automated tests pass, none skipped, including a test that really stops and restarts PostgreSQL and a test that upgrades a database built by the previous version.
- Real Google Chrome, phone and desktop: 39 of 39 steps pass with no browser errors (reading without login, no download control, range pieces only, page navigation, zoom, fullscreen, pending and rejected are private, reports with screenshot, requests, anonymous voting, admin login, upload, publish, unpublish, password change).
- The signing code matches the example in AWS's documentation.

## Not verified or not run

1. **Real `npm install`, real `vite build`, complete front-end type check.** No network. The page code was bundled with esbuild and Tailwind, and checked with a rough type check; run `npm install && npm run build` yourself first. Packages not installed here: `@neondatabase/serverless`, `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `lucide-react`, `@types/react`. (A new chat can install packages if you allow package installs in the network settings.)
2. **Cloudflare Turnstile.** Required in production; the widget and its verification were never run. Wrong or missing keys make the public forms refuse (tested).
3. **Neon.** The real driver and the real suspend and resume were never used; a local PostgreSQL that was refused, killed and restarted stood in.
4. **Tigris.** Signature acceptance, CORS for browser uploads to a private bucket, and behaviour past the free quota. A fallback exists (`docs/TIGRIS-SETUP.md`).
5. **Vercel.** The build, rewrites, function limits and how streamed responses are metered against Fast Origin Transfer.
6. **Real `pg_dump` and `pg_restore` against Neon.**
7. **Other browsers and real phones.** Only Chrome was used.
8. **Deployment and a public demo link.** Not made. No Vercel account or credentials were available and the build environment had no network. A separate, private **interface preview** with made-up sample data and no backend, database, storage or admin area was made on request. It shows how the pages look and feel; it tests nothing about the real API, security or limits, and it is not part of this ZIP.

## Known behaviours to be aware of

- **No absolute copy protection.** People can screenshot, photograph or script the same requests the viewer sends. The site makes downloading and bulk copying harder; it does not make copying impossible.
- **Reading is not free of cost.** Each view streams through Vercel and reads from Tigris. PDF.js often reads most of a scanned file when it opens it (measured: a 4.65 MB scan took 5 pieces, the whole file). Vercel Hobby includes 10 GB of Fast Origin Transfer a month, about 2,100 whole-file views of a file that size (my arithmetic). Compress PDFs before upload. See `docs/FREE-TIER-LIMITATIONS.md` section 3A.
- A reading link lasts 15 minutes (configurable) but stops working the moment the note is unpublished.
- Someone who clears their cookies can vote again on the same request; Turnstile and rate limits limit this.
- The Neon Free compute allowance (100 CU-hours a month) can be reached by sustained traffic, including bots.
- Administrator password hashes from the earlier version are not carried over; each administrator needs a new password from the command line.

## Left for you

1. On a computer with network access, run `npm install` and `npm run build`, and fix anything the real build reports.
2. Create the Neon project (AWS region), the Tigris private bucket and key, a Cloudflare Turnstile widget, and a Vercel project, following the guides.
3. Take a database backup. If the database came from the earlier version, read `docs/MIGRATION.md` and run `npm run migrate` (with `-- --confirm-drop-student-data` only if you accept losing student accounts).
4. Set the environment variables (`docs/ENVIRONMENT.md`), create each administrator's password with `npm run admin`, and deploy **only when you decide to**.
5. Do the 13 post-deployment checks in `docs/DEPLOYMENT.md` section 9.
6. Take your first backups and try one restore.
7. Put a monthly reminder in your calendar for the three usage dashboards, with Vercel's Fast Origin Transfer first.
