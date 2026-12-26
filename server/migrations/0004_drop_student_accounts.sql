-- 0004_drop_student_accounts: removes the student account tables and the columns that pointed at them.
--
-- THIS FILE DELETES DATA (student names, e-mail addresses, password hashes and the download counters).
-- It never touches PDFs, notes, reports, requests, votes, subjects, chapters or the audit log.
-- Guards (the file stops and changes nothing when one of them fails):
--   1. every administrator must already be in the admins table (0003 copies them);
--   2. if the database still holds student accounts, you must confirm with
--        npm run migrate -- --confirm-drop-student-data
--      after taking a backup (docs/BACKUP-RESTORE.md). A database without students (a fresh install) needs no confirmation.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "user" u WHERE u."role" = 'admin' AND NOT EXISTS (SELECT 1 FROM admins a WHERE a.id = u."id")) THEN
    RAISE EXCEPTION 'Some administrator accounts are not in the admins table yet. Nothing was changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM "user" WHERE "role" <> 'admin')
     AND coalesce(current_setting('app.confirm_drop_student_data', true), '') <> 'yes' THEN
    RAISE EXCEPTION 'This database still holds student accounts. Take a backup, then run: npm run migrate -- --confirm-drop-student-data (nothing was changed).';
  END IF;
END $$;

DROP TABLE password_reset_links;
ALTER TABLE mistake_reports DROP COLUMN user_id;
ALTER TABLE note_requests DROP COLUMN user_id;
ALTER TABLE note_request_votes DROP COLUMN user_id;
ALTER TABLE notes DROP COLUMN uploaded_by_user_id;
ALTER TABLE notes DROP COLUMN download_count;
DROP TABLE "session";
DROP TABLE "account";
DROP TABLE "verification";
DROP TABLE "rateLimit";
DROP TABLE "user";
