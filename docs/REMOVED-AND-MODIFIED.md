# What was removed, what was changed, what was kept (version 3.0.0)

Version 3.0.0 turns the library into a **public reader**: nobody except administrators has an account, and no PDF can be downloaded through the site.
Policy: *Students: no registration, no login, no PDF download, free public PDF reading. Admin: secure login and full administrative control.*

This list was made by comparing the previous Vercel version of this project with the current tree.

## 1. Removed

### Student accounts and everything around them

| Area | Removed |
|---|---|
| Library | **Better Auth** (`better-auth` is no longer in `package.json`), its gateway, its database adapter and its e-mail hooks |
| Sign-up and sign-in | Registration, e-mail/password login, Google login, e-mail verification, password reset by e-mail, "forgot password" |
| Student area | Profile, "my reports", "my requests", account settings, session list, sign-out-everywhere |
| Pages | `AuthPages.tsx`, `AccountPages.tsx`, and the routes `/login`, `/register`, `/profile`, `/reset-password`, `/my-*` (they now show the normal "page not found" screen, no form) |
| Front-end code | `services/auth.ts`, `hooks/useSession.tsx`, every login/registration button, nav link, popup and "please sign in" message |
| Admin | The "users" page, "send reset link" and "list reset links" (`/admin/users` no longer exists) |
| API routes | `/api/auth/*` (the whole Better Auth surface), `GET /api/me`, `GET /api/me/reports`, `GET /api/me/requests`, `PATCH /api/me/profile`, `GET /api/admin/users`, `PATCH /api/admin/users/:id`, `POST /api/admin/users/:id/reset-link`, `GET /api/admin/reset-links` |
| E-mail | Sending of any e-mail (`RESEND_API_KEY`, `EMAIL_FROM`). The site now sends none |
| Database | Tables `user`, `account`, `session`, `verification`, `rateLimit`, `password_reset_links`; the `user_id` column on reports, requests and votes; `uploaded_by_user_id` on notes (migration `0004`, guarded; see `docs/MIGRATION.md`) |

### PDF download, completely

| Area | Removed |
|---|---|
| Buttons | Every "Download" button, link and menu item (reading page, lists, admin lists) |
| API routes | `GET /api/notes/:id/file-url` (signed storage address), `GET /api/notes/:id/stream`, `GET /api/admin/notes/:id/file-url`, `GET /api/admin/notes/:id/stream` |
| Storage | Signed GET addresses for visitors. The app no longer creates any address that points at the bucket for reading. The bucket stays private, and `docs/TIGRIS-SETUP.md` says to keep it so |
| Counters | `download_count` column, download totals in the admin overview, "most downloaded" ordering (now "most viewed") |
| Settings | `PDF_DELIVERY`, `SIGNED_URL_TTL_SECONDS` |
| Front-end code | `services/files.ts` |

Nothing was only *hidden*: the routes are gone from the server, and `server/test/pdf.test.ts` (test 15) and the browser test check that guessed download addresses answer 404 or 405.

## 2. Added

| What | Why |
|---|---|
| Administrator login of its own: tables `admins` and `admin_sessions`, scrypt password hashes, `__Host-` session cookie, login rate limits, `npm run admin` command (`docs/ADMIN-AUTH.md`) | Admin protection had to stay, without the removed library |
| Reading link and piece-by-piece PDF stream: `POST /api/notes/:id/viewer`, `GET /api/pdf/:token` (and the admin twins) | Public reading without a download route or a bucket address (`docs/SECURITY-TESTING.md`) |
| PDF.js viewer with page navigation, zoom, fit width, fit page, fullscreen, no Download or Print control | The only way to read |
| Cloudflare Turnstile on report, request, suggestion, removal request and first vote (`/api/config` tells the browser) | Spam protection without accounts; required in production |
| Anonymous voting by a device cookie (`pn_dev`), stored only as a keyed hash, one vote per device per request | Votes without accounts |
| Screenshot upload for "report a mistake": `PUT /api/reports/:id/image`, viewed by admins at `GET /api/admin/reports/:id/image` | Asked for in the update prompt |
| Change-password page for admins, `POST /api/admin/account/password` | Admins no longer have an e-mail reset |
| Migrations `0003_public_reader.sql`, `0004_drop_student_accounts.sql` | Safe upgrade of existing data |
| Settings `APP_SECRET`, `SITE_URL`, `TURNSTILE_*`, `VIEW_TOKEN_TTL_SECONDS`, `PDF_MAX_RANGE_KB`, `UPLOAD_URL_TTL_SECONDS`, `ADMIN_SESSION_DAYS`, `REPORT_IMAGE_MAX_KB`, `REPORT_IMAGES_PER_DAY` | See `docs/ENVIRONMENT.md` (the old names `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` are still accepted) |

## 3. Modified

| Area | Change |
|---|---|
| Home / browse | Opens straight to the notes: Home, academic year, subject, chapter, question, reader. A line says no account is needed |
| Reading page | Shows the viewer and the message "Read your Physics Notes online. PDF downloads are not available." next to it. "Report a mistake" is on every note |
| Requests page | Note request, suggestion box and voting work for everyone; chapter is required for a note request |
| Reports | Text and an optional screenshot (shrunk in the browser, checked again on the server); no reporter identity stored |
| Admin | Own login form at `/admin`, password change, logout. Overview shows administrators, not students or downloads. Reports show their screenshot. Upload keeps the direct-to-bucket route with the relay fallback |
| Security headers | Content-Security-Policy allows only this site, Turnstile and (for the admin's direct upload) Tigris hosts; objects and framing are forbidden. The viewer itself never talks to storage |
| Backup and restore | Now also saves and restores report screenshots; metadata backup includes requests, suggestions, votes and reports; no student data exists in it (`docs/BACKUP-RESTORE.md`) |
| Audit log | New events `admin.login`, `admin.password_change`, `admin.password_set_cli`; student events are no longer produced (old rows stay) |
| Policy tests | `server/test/policy.test.ts` fails the build if an authentication library, a student route, a download route, a download counter or a storage address returns |
| Documentation | README and every file in `docs/` rewritten for this version. `docs/BETTER-AUTH.md` deleted |

## 4. Kept as it was

- Structure: academic year, subject, chapter, question. **One question = one PDF.**
- PDF metadata, original author, uploaded by, college name, source and reference details.
- Approval workflow and statuses: Pending, Approved, Published, Rejected, Removed. Only Published notes can be read; Pending, Rejected and Removed ones answer "not found".
- Admin dashboard, upload (single, direct), replace and remove PDF, publish and unpublish, years, subjects and chapters management, removal requests, system status, audit log, backup and restore.
- Free-tier stack: Vercel Hobby, Neon PostgreSQL Free, Tigris with a private bucket. No paid service is required, and no payment method is needed for the first setup (see `docs/FREE-TIER-LIMITATIONS.md` for what each free plan can and cannot do).
- Search, popular and recent lists, requests list ordering.
- Migrations `0001` and `0002`, byte for byte.
- No fake keep-alive or scheduled database queries.

## 5. Data that survives an upgrade

Notes and PDF records, years, subjects, chapters, upload records, reports, requests and suggestions, votes (counted once each), audit entries, administrator accounts (they need a new password, see `docs/MIGRATION.md`).
Dropped by `0004` only after confirmation: student accounts and their sessions, and download counters.
