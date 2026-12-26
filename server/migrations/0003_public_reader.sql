-- 0003_public_reader: students no longer have accounts; only administrators sign in.
--
-- This file ONLY adds things and relaxes constraints. Every existing row is kept:
--   * administrators are copied from "user" into the new admins table (without a password: set one with
--     `npm run admin -- password <email>`, see docs/ADMIN-AUTH.md);
--   * notes remember the uploader's name in a plain column instead of pointing at a student table;
--   * reports, requests and votes lose their NOT NULL link to a student but keep every row; each old vote
--     becomes an anonymous voter id (a one-way SHA-256 of the old account id), so no vote is lost or doubled.
-- The student tables themselves are removed by 0004_drop_student_accounts.sql, which refuses to run on a
-- database that still holds student accounts unless you confirm it (see docs/MIGRATION.md).

CREATE TABLE admins (
  id            text        PRIMARY KEY,
  email         text        NOT NULL,
  name          text        NOT NULL,
  password_hash text,                       -- NULL = cannot sign in until a password is set from the command line
  disabled      boolean     NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE UNIQUE INDEX admins_email_key ON admins (lower(email));

-- Sessions are stored by the SHA-256 of the cookie value, so a copy of this table cannot be used to sign in.
CREATE TABLE admin_sessions (
  token_hash   text        PRIMARY KEY,
  admin_id     text        NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_admin_sessions_admin ON admin_sessions (admin_id);
CREATE INDEX idx_admin_sessions_expiry ON admin_sessions (expires_at);

INSERT INTO admins (id, email, name, password_hash, disabled, created_at)
SELECT "id", lower("email"), "name", NULL, "banned", "createdAt" FROM "user" WHERE "role" = 'admin';

-- notes: who uploaded, as plain text
ALTER TABLE notes ADD COLUMN uploaded_by_name text;
ALTER TABLE notes ADD COLUMN uploaded_by_admin_id text;
UPDATE notes
   SET uploaded_by_name = COALESCE((SELECT u."name" FROM "user" u WHERE u."id" = notes.uploaded_by_user_id), 'অ্যাডমিন'),
       uploaded_by_admin_id = (SELECT a.id FROM admins a WHERE a.id = notes.uploaded_by_user_id);
ALTER TABLE notes ALTER COLUMN uploaded_by_name SET NOT NULL;
ALTER TABLE notes ALTER COLUMN uploaded_by_user_id DROP NOT NULL;
ALTER TABLE notes DROP CONSTRAINT notes_uploaded_by_user_id_fkey;

-- mistake reports: public, optional text, optional screenshot kept in the private bucket
ALTER TABLE mistake_reports ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE mistake_reports DROP CONSTRAINT mistake_reports_user_id_fkey;
ALTER TABLE mistake_reports ALTER COLUMN description DROP NOT NULL;
ALTER TABLE mistake_reports ADD COLUMN image_key text;
ALTER TABLE mistake_reports ADD COLUMN image_type text;
ALTER TABLE mistake_reports ADD COLUMN image_size integer;
CREATE UNIQUE INDEX uq_reports_image_key ON mistake_reports (image_key) WHERE image_key IS NOT NULL;

-- note requests and suggestions: public
ALTER TABLE note_requests ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE note_requests DROP CONSTRAINT note_requests_user_id_fkey;

-- votes: one per anonymous voter id and request
ALTER TABLE note_request_votes ADD COLUMN voter_hash text;
UPDATE note_request_votes SET voter_hash = encode(sha256(convert_to('legacy-user:' || user_id, 'UTF8')), 'hex');
ALTER TABLE note_request_votes ALTER COLUMN voter_hash SET NOT NULL;
ALTER TABLE note_request_votes DROP CONSTRAINT note_request_votes_pkey;
ALTER TABLE note_request_votes ADD PRIMARY KEY (request_id, voter_hash);
ALTER TABLE note_request_votes ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE note_request_votes DROP CONSTRAINT note_request_votes_user_id_fkey;

-- audit log: the actor is now an administrator id (kept as it was; admin ids equal their old user ids)
ALTER TABLE audit_logs DROP CONSTRAINT audit_logs_actor_id_fkey;

-- download counters are going away; the "popular" list now uses views
DROP INDEX idx_notes_published_popular;
CREATE INDEX idx_notes_published_viewed ON notes (view_count DESC, id) WHERE status = 'published' AND view_count > 0;
