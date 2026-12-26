# Environment variables

Set these in Vercel (Project, Settings, Environment Variables, Production). For local work copy `.env.example` to `.env`; it is git-ignored.
A test (`server/test/policy.test.ts`) checks that every variable the code reads is listed in `.env.example` and that no secret has a value there.
Missing or malformed settings are reported by **name only**, never by value.

## Required

| Variable | What it is |
|---|---|
| `DATABASE_URL` | Neon **pooled** connection string (the host contains `-pooler`). Used by the running site |
| `APP_SECRET` | At least 32 random characters (`openssl rand -base64 48`). Signs reading links, screenshot-upload links and the anonymous voter id. Changing it ends open reading links and forgets who voted |
| `SITE_URL` | The public address, exactly: `https://your-project.vercel.app`, no trailing slash, no path. Cookies and the same-origin check depend on it |
| `TIGRIS_BUCKET`, `TIGRIS_ACCESS_KEY_ID`, `TIGRIS_SECRET_ACCESS_KEY` | The private bucket and a key limited to it (`docs/TIGRIS-SETUP.md`) |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile (free). **Required in production**: without both keys the site refuses reports, requests, suggestions, votes and removal requests (it fails closed) and the admin status page shows a critical warning |

## Used by commands, not by the running site

| Variable | What it is |
|---|---|
| `DATABASE_URL_UNPOOLED` | Neon **direct** connection string. Read by `npm run migrate`, `npm run admin`, the backup commands and restores only |

## Optional

| Variable | Default | Range | Meaning |
|---|---|---|---|
| `TRUSTED_ORIGINS` | empty | | Extra addresses allowed to call the API (comma separated), for example a second domain |
| `ENVIRONMENT` | empty | | `development` on your own computer so `http://localhost` works and the spam check is skipped when no Turnstile keys are set. Leave empty on Vercel |
| `TIGRIS_ENDPOINT` | `https://t3.storage.dev` | | Change only if Tigris tells you to |
| `TIGRIS_REGION` | `auto` | | |
| `TIGRIS_URL_STYLE` | `virtual` | `virtual`, `path` | |
| `VIEW_TOKEN_TTL_SECONDS` | 900 | 120 to 3600 | Life of one reading link. The open viewer renews it by itself |
| `PDF_MAX_RANGE_KB` | 1024 | 64 to 4096 | Largest piece of a PDF one request returns. Keeps each answer far below Vercel's 4.5 MB response limit. Smaller means more requests per view |
| `UPLOAD_URL_TTL_SECONDS` | 600 | 120 to 1800 | Life of the admin's signed upload link |
| `ADMIN_SESSION_DAYS` | 7 | 1 to 30 | Administrator sign-in lasts this long; 24 hours without use also ends it |
| `MAX_PDF_MB` | 25 | 1 to 200 | Largest PDF the admin may upload |
| `REPORT_IMAGE_MAX_KB` | 2048 | 100 to 4000 | Largest screenshot attached to a mistake report |
| `REPORT_IMAGES_PER_DAY` | 200 | | Screenshots the whole site accepts per day |
| `VERCEL_SUPPORT_LARGE_REQUEST_BODY` | empty | | Set to `1` only if you must relay admin uploads larger than 4.4 MB through the site (Vercel's public-beta opt-in, 20 MiB). Read Vercel's current documentation first |
| `TIGRIS_STORAGE_LIMIT_MB` | 4500 | | Your own ceiling for storage warnings and for refusing new uploads (HTTP 507). Not read from Tigris |
| `NEON_STORAGE_LIMIT_MB` | 512 | | Your own ceiling for the status page. Neon's pages disagree on the Free size (0.5 or 1 GB); raise it only after your Neon console shows more |
| `CONTACT_EMAIL` | empty | | Shown on the Contact page |
| `DB_POOL_MAX`, `DB_IDLE_MS`, `DB_CONNECT_TIMEOUT_MS` | 3, 10000, 7000 | | Database connection settings of the running site. Rarely need a change |

## Removed in 3.0.0

| Variable | Why it is gone |
|---|---|
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | Replaced by `APP_SECRET` and `SITE_URL`. **The old names are still accepted**, so an existing project keeps running until you rename them |
| `PDF_DELIVERY` | There is only one way to read: through the API in pieces. No signed storage links, no proxy switch |
| `SIGNED_URL_TTL_SECONDS` | There are no signed read links. See `VIEW_TOKEN_TTL_SECONDS` |
| `RESEND_API_KEY`, `EMAIL_FROM` | Nothing is e-mailed. Administrators get passwords from the command line |
