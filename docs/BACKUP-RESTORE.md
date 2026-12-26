# Backup, restore and rollback

Two kinds of data exist and each has its own backup:

| Data | Where it lives | Backup command | Where the backup goes |
|---|---|---|---|
| Administrator accounts, notes' details, reports, requests, votes, audit log | Neon PostgreSQL | `npm run backup:db` (full) and `npm run backup:metadata` (readable JSON of notes, the subject tree, reports, requests and votes) | `backups/` on **your computer** |
| The PDF files and the report screenshots | Tigris bucket | `npm run backup:files` | `backups/files/` and `backups/files/report-images/` on **your computer** |

Backups are never written into Tigris. That would use the free 5 GB twice.
The `backups/` folder is git-ignored. The full database dump contains **the administrators' e-mail addresses and password hashes** and the text of the reports, requests and suggestions people sent. The site stores no student accounts, so there are none in it (a database upgraded from the earlier version has none after migration `0004`). Keep the folder private, for example on an encrypted drive. Do not put it on a public site or in a public repository.

Neon's Free plan has a short instant-restore window (one Neon page says 6 hours). Treat it as a safety net for mistakes made today, not as a backup.

## 1. Before any backup command

All commands read the same settings as the site. For the three backup commands that touch the database, use the **direct** Neon string (`DATABASE_URL_UNPOOLED`).

1. Copy `.env.example` to `.env` and fill it in (`.env` is git-ignored).
2. Quote every value in `.env` with single quotes, because connection strings contain `&`:
   `DATABASE_URL_UNPOOLED='postgresql://...?sslmode=require'`
3. Load it into your shell and run the command:

```
set -a; . ./.env; set +a
npm run backup:db
```

`backup:db` needs the PostgreSQL client programs (`pg_dump`, version 16 or newer) on your computer. The other three commands do not.

## 2. Taking backups

| Command | What it does | Output |
|---|---|---|
| `npm run backup:db` | `pg_dump` in custom format, no owners or privileges | `backups/db-YYYY-MM-DD-HH-MM.dump` |
| `npm run backup:metadata` | Notes (all statuses except half-finished uploads) with their file size, checksum and storage key, plus years, subjects, chapters, and the public submissions: reports, note requests and suggestions, and votes (a vote holds only a one-way voter code, no address and no account) | `backups/metadata-YYYY-MM-DD.json` |
| `npm run backup:files` | Reads each PDF and each report screenshot from the bucket with your own storage key (a maintenance script on your computer, not a website route), checks the PDF's SHA-256 and the screenshot's size against the database, and skips files already saved and still matching | `backups/files/<note id>.pdf`, `backups/files/report-images/<report id>` |

A sensible habit: run `backup:db` and `backup:files` once a month and after any big upload session. Run `backup:files` again later and it fetches only the new PDFs.
Copy the folder to a second place (another drive or a private cloud folder). A backup that exists in one place only is not much of a backup.

`backup:files` reads every PDF and screenshot once. Each read counts as a request against Tigris's monthly free reads (100,000 as read on 19 to 20 December 2026), which is small beside that allowance, but do not run it in a loop.

## 3. Restoring the database

The safest method never touches the live database until the restored copy has been checked.

1. In Neon create a **new** project (or a branch) and copy its direct connection string.
2. Restore into it:

```
pg_restore --no-owner --no-privileges --dbname 'postgresql://...new project, direct string...' backups/db-2027-01-15-09-30.dump
```

3. Check it in the Neon SQL Editor: `SELECT count(*) FROM notes;` `SELECT count(*) FROM admins;`
4. Point the site at it: change `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` in Vercel to the new project's strings and redeploy.
5. Keep the old project until you are sure. Delete it only when you have a fresh backup of the new one.

Restoring over the live database (`--clean`) is possible but is how data gets lost. Do not do it without a second backup taken first.

Administrator sessions are part of the dump. They stay valid after a restore only if the dump was taken recently and `APP_SECRET` is unchanged (it also signs reading links, upload links and the voter codes, so **keep the same `APP_SECRET`** or existing votes could be counted again from the same devices). Otherwise administrators simply sign in again. If an administrator's password was changed after the dump, the restored (older) password applies; reset it with `npm run admin -- password <email>`.

## 4. Restoring the PDFs

If the bucket is new or has lost files, after the database is restored:

```
set -a; . ./.env; set +a      # with TIGRIS_* pointing at the new bucket
npm run restore:files -- backups/files
```

For each note the database says has a file, and each report with a screenshot, the command checks whether the object exists in the bucket. It uploads only the missing ones, from `backups/files/<note id>.pdf` and `backups/files/report-images/<report id>`. It
refuses to upload a backup file whose size or checksum does not match the database, and it lists every problem at the end (a missing backup file, a mismatch). Run it again after fixing the cause; it is safe to repeat.

## 5. If only the metadata is lost or you want to read it

`backups/metadata-*.json` is readable text. It is for looking things up or for rebuilding the notes table by hand in an emergency. It is not the main way to restore. Use the `.dump`.

## 6. Rolling back a bad deployment

| Situation | What to do |
|---|---|
| New code is broken, the database is fine | In Vercel open Deployments, find the last good one, and use Promote or Instant Rollback if your plan shows it, otherwise redeploy that commit |
| A migration was applied and the old code cannot run on it | Migrations `0001` to `0003` only add or relax things. **`0004` drops the student tables and cannot be undone** except from the dump taken before it (section 3, and `docs/MIGRATION.md`) |
| Data was deleted by mistake | Within Neon's instant-restore window use Neon's restore; otherwise restore the dump into a new project (section 3). Deleted PDFs: `restore:files` (section 4) |
| An admin deleted a note | The database row is gone, but the PDF file is removed too. Restore the database from a dump first, then `restore:files` |

Take a `backup:db` immediately **before** every `npm run migrate` on the real database.

## 7. Practice once

A backup you have never restored is a hope, not a backup. Once, soon after going live, restore a dump into a throwaway Neon project and open the Admin Status page against it. The automated tests save and restore PDFs, report screenshots and the public submissions against a local database and a stand-in bucket
(`server/test/backup.test.ts`), but the real `pg_dump`/`pg_restore` path against Neon was not run from the build environment.
