-- 0001_auth: Better Auth tables (PostgreSQL / Neon).
--
-- These follow the Better Auth core schema plus the `admin` plugin columns and the database-backed
-- `rateLimit` table, as documented at https://better-auth.com/docs . Column names are Better Auth's
-- default camelCase names (quoted, because PostgreSQL folds unquoted identifiers to lower case).
-- After the first `npm install`, run `npx auth@latest check schema` (see docs/BETTER-AUTH.md): it compares
-- this file with what the installed Better Auth version expects.
--
-- Timestamps are timestamptz. Nothing here deletes or rewrites existing data.

CREATE TABLE "user" (
  "id"            text        PRIMARY KEY,
  "name"          text        NOT NULL,
  "email"         text        NOT NULL UNIQUE,
  "emailVerified" boolean     NOT NULL DEFAULT false,
  "image"         text,
  "createdAt"     timestamptz NOT NULL DEFAULT now(),
  "updatedAt"     timestamptz NOT NULL DEFAULT now(),
  -- admin plugin
  "role"          text        NOT NULL DEFAULT 'user' CHECK ("role" IN ('user', 'admin')),
  "banned"        boolean     NOT NULL DEFAULT false,
  "banReason"     text,
  "banExpires"    timestamptz,
  -- application fields, declared to Better Auth as user.additionalFields
  "collegeName"   text        NOT NULL,
  "academicYear"  integer     NOT NULL CHECK ("academicYear" BETWEEN 1 AND 4)
);
CREATE UNIQUE INDEX "user_email_lower_key" ON "user" (lower("email"));
CREATE INDEX "user_created_idx" ON "user" ("createdAt" DESC);

CREATE TABLE "session" (
  "id"             text        PRIMARY KEY,
  "expiresAt"      timestamptz NOT NULL,
  "token"          text        NOT NULL UNIQUE,
  "createdAt"      timestamptz NOT NULL DEFAULT now(),
  "updatedAt"      timestamptz NOT NULL DEFAULT now(),
  "ipAddress"      text,
  "userAgent"      text,
  "userId"         text        NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "impersonatedBy" text
);
CREATE INDEX "session_user_idx" ON "session" ("userId");

CREATE TABLE "account" (
  "id"                    text        PRIMARY KEY,
  "accountId"             text        NOT NULL,
  "providerId"            text        NOT NULL,
  "userId"                text        NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "accessToken"           text,
  "refreshToken"          text,
  "idToken"               text,
  "accessTokenExpiresAt"  timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope"                 text,
  "password"              text,         -- scrypt hash written by Better Auth for providerId = 'credential'
  "createdAt"             timestamptz NOT NULL DEFAULT now(),
  "updatedAt"             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "account_user_idx" ON "account" ("userId");

CREATE TABLE "verification" (
  "id"         text        PRIMARY KEY,
  "identifier" text        NOT NULL,
  "value"      text        NOT NULL,
  "expiresAt"  timestamptz NOT NULL,
  "createdAt"  timestamptz NOT NULL DEFAULT now(),
  "updatedAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");

-- rateLimit: used by Better Auth when rateLimit.storage = "database" (in-memory counters do not work on serverless).
CREATE TABLE "rateLimit" (
  "id"          text   PRIMARY KEY,
  "key"         text   NOT NULL,
  "count"       integer NOT NULL,
  "lastRequest" bigint NOT NULL          -- milliseconds since the epoch
);
CREATE UNIQUE INDEX "rateLimit_key_key" ON "rateLimit" ("key");

-- Password-reset links. Written by sendResetPassword ONLY when no e-mail provider is configured, so an
-- admin can hand the link to the student. When RESEND_API_KEY is set, links are e-mailed and never stored.
CREATE TABLE password_reset_links (
  id         text        PRIMARY KEY,
  user_id    text        NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  url        text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX idx_reset_links_user ON password_reset_links (user_id, created_at DESC);
