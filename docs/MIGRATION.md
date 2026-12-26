# Migration: removing student accounts and downloads (version 3.0.0)

This guide is about **upgrading a database that was created by the earlier version** (student accounts, Better Auth, downloads).
A brand-new database needs none of this: `npm run migrate` builds the final schema in one go, with no confirmation.

History, for orientation: the library began on Cloudflare (Workers, D1, R2), moved to Vercel + Neon + Better Auth + Tigris, and is now the public-reader version described here.
The earlier versions were never deployed from this project, so you may have no old data at all. If so, skip this guide.

## 1. What the migrations do

| File | Kind | What it does |
|---|---|---|
| `0001_auth.sql`, `0002_domain.sql` | unchanged | The earlier schema. Never edited, so databases that already applied them stay valid (the runner refuses edited files) |
| `0003_public_reader.sql` | **only adds or relaxes** | Creates `admins` and `admin_sessions`. Copies every administrator from the old `"user"` table into `admins` **without a password**. Notes get a plain `uploaded_by_name` (and `uploaded_by_admin_id`). Reports, requests and votes lose their NOT NULL link to a student but **keep every row**. Reports gain optional screenshot columns. Each old vote becomes an anonymous voter id (a one-way SHA-256 of the old account id), so no vote is lost or counted twice. The "popular" index moves from downloads to views |
| `0004_drop_student_accounts.sql` | **destructive, guarded** | Drops the student tables (`password_reset_links`, `session`, `account`, `verification`, `rateLimit`, `user`) and the student columns (`user_id` on reports, requests and votes; `uploaded_by_user_id` on notes; `download_count` on notes) |

What is **never** deleted: notes, PDF records and metadata, academic years, subjects, chapters, upload records, reports, requests and suggestions, votes, audit log entries, administrator accounts.
The PDF files in the bucket are not touched by any migration.

## 2. The guard on 0004

`0004` refuses to run (and rolls back, changing nothing) in two cases:

1. **An administrator in `"user"` is not in `admins`.** That would lock someone out. Run `0003` first (the runner always does, in order).
2. **Non-administrator accounts exist** (real students) and you have not confirmed. The error tells you how many. Dropping them cannot be undone except from a backup.

To confirm, after taking a backup:

```
npm run backup:db
set -a; . ./.env; set +a
npm run migrate -- --confirm-drop-student-data
```

The flag sets a session setting (`app.confirm_drop_student_data`) that the SQL file checks. Without it, a database that holds only administrators upgrades with no flag.

## 3. Upgrade steps

1. `npm run backup:db` (and `npm run backup:metadata`). Keep the files private: they contain student e-mail addresses and password hashes until `0004` has run.
2. Deploy order: run the migration **first**, then deploy the new code. The old code stops working once the student tables are gone, so do both in one sitting, and prefer a quiet hour.
3. `npm run migrate` (add `-- --confirm-drop-student-data` if it tells you students exist and you accept losing their accounts).
4. For **each** administrator, set a password: `npm run admin -- password <email>` (`docs/ADMIN-AUTH.md`). Better Auth's password hashes are not carried over, so they cannot sign in until you do.
5. Rename the environment variables if you like: `BETTER_AUTH_SECRET` to `APP_SECRET`, `BETTER_AUTH_URL` to `SITE_URL` (the old names still work). Add the two Turnstile keys, which are now **required** in production. Remove `RESEND_API_KEY`, `EMAIL_FROM`, `PDF_DELIVERY`, `SIGNED_URL_TTL_SECONDS`.
6. Update the bucket's CORS rule to `PUT,HEAD` only (`docs/TIGRIS-SETUP.md` section 4). Optional but tidier.
7. Do the checks in `docs/DEPLOYMENT.md` section 9.

## 4. What users and data look like afterwards

- Old student accounts (if you confirmed) are gone; nothing on the site refers to them. Votes they cast remain, counted, without any link to a person.
- Who reported, requested or voted is no longer recorded. Old reports and requests keep their text and status. The admin area shows no reporter identity any more.
- Notes keep "uploaded by" as plain text (the uploader's name at the time).
- Download counts are dropped. View counts stay.
- Old sessions (students and admins) are gone. Administrators sign in again with the new form.

## 5. How the migration was tested

`server/test/migrate.test.ts` builds a database as the previous version left it (accounts, Better Auth tables, uploads, reports, requests, votes, audit entries, download counters), then upgrades it:

- without the confirmation, `0004` refuses, rolls back, and **nothing is lost**;
- after `0003` alone: administrators are copied without a password, uploaders and votes are converted, nothing is deleted;
- with the confirmation the student tables go and every PDF record, note, report, request, vote and audit entry stays;
- a previous-version database with only administrators upgrades without the flag;
- a fresh install reaches the final schema with no flag; a second run applies nothing; an edited applied file is refused; a failing new file is rolled back completely.

This ran against a real local PostgreSQL 16, **not against Neon**. Take the backup anyway.

## 6. Going back

Restore the dump you took in step 1 into a new Neon project (`docs/BACKUP-RESTORE.md` section 3) and deploy the previous version's code against it. There is no "down" migration: `0004` cannot be undone in place.
