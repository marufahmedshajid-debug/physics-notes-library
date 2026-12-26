# Deploying to Vercel Hobby (with Neon and Tigris)

Nothing has been deployed for you. Follow this guide when you decide to go live. Every step that creates an account,
a database, a bucket or a deployment is yours to do. Take about an hour for the first time.

## 0. What you need

- A computer with Node 22 and Git (for the first database setup and for creating administrators; the website itself runs online afterwards).
- Accounts at Vercel, Neon, Tigris and Cloudflare (only for the free Turnstile spam check). As of 19 to 20 December 2026 the providers' own pages say the Neon Free plan and the Tigris
  free tier need no credit card to start. Vercel's Hobby plan is free. Check each sign-up page when you register, because they can change.
  If any of them asks for a card, stop and read `docs/FREE-TIER-LIMITATIONS.md` first.
- Vercel Hobby is for non-commercial, personal use only. A free notes library for students fits. Selling access, showing
  adverts or running it for a business does not, and would need the Pro plan.

## 1. Prepare the source

```
unzip Physics-Notes-Library-Public-Reader.zip
cd physics-notes-vercel
npm run install:all
```

This package has no `package-lock.json` files, because the build environment could not reach the npm registry. The first
`npm run install:all` creates them (one in the project folder, one in `frontend/`). **Commit both**, so that Vercel installs exactly the versions you tested with.
Then run `npm run typecheck` and `npm test` (see `docs/SECURITY-TESTING.md` section 6) and `npm run build` once on your own computer: they use the real packages
(Vite, React types, the Neon driver), which the build environment never had.

Put the folder in a Git repository on GitHub, GitLab or Bitbucket if you want Vercel to deploy it automatically. Never commit a `.env` file (`.gitignore` already excludes it).

## 2. Create the database (Neon)

Follow `docs/NEON-SETUP.md`. At the end you have two connection strings: a pooled one and a direct one.

## 3. Create the PDF bucket (Tigris)

Follow `docs/TIGRIS-SETUP.md`. At the end you have a bucket name, an access key and a secret key, and the bucket allows your site to upload (admin uploads only).

## 4. Create the Turnstile widget (Cloudflare, free)

In the Cloudflare dashboard open Turnstile and add a widget for your site's hostname (managed mode is fine). Copy the **site key** and the **secret key**.
Without them the public forms stay closed in production (this is deliberate: no spam check, no forms). The widget itself could not be run from the build environment; see check 11 below.

## 5. Create the secrets and the tables

```
openssl rand -base64 48        # use the output as APP_SECRET
```

Copy `.env.example` to `.env` and fill it in (`docs/ENVIRONMENT.md` explains each name). For the first run on your computer put the Neon direct string in `DATABASE_URL_UNPOOLED`. Quote values with single quotes.

```
set -a; . ./.env; set +a
npm run migrate
```

A **new, empty** Neon database needs nothing else. If you are upgrading a database that already holds student accounts, read `docs/MIGRATION.md` first, take a `pg_dump` backup, and use the confirmation flag it describes.

Create the first administrator (it asks for a password; 12 characters or more):

```
npm run admin -- create you@example.com "Your Name"
```

## 6. Create the Vercel project

1. In Vercel choose Add New, then Project, and import the repository (or run `npx vercel` in the folder and answer the questions).
2. Leave the Root Directory as the repository root. `vercel.json` already sets: no framework preset, install command, build command
   (`npm --prefix frontend run build`), output directory `frontend/dist`, a 30-second limit for the API function, the `/api` rewrite,
   the single-page-app rewrite and the security headers.
3. Open Settings, then Environment Variables, and add every name from `.env.example` that has a value (use the pooled string for `DATABASE_URL`). Apply them to Production. Leave `ENVIRONMENT` empty.
4. Regions. Vercel's documentation says new projects run their functions in Washington, D.C. (`iad1`) by default. The simplest setup that
   needs no setting at all is a Neon project in **AWS US East 1 (N. Virginia)**, which sits next to it. Visitors in Bangladesh still get the
   pages and scripts from Vercel's nearby edge network; only the API calls travel to the function's region. If your dashboard offers a Function Region
   setting and you prefer Singapore (`sin1`), create the Neon project in AWS Asia Pacific (Singapore) instead and set both. Keep the function and the database in the same area.
5. Check that your account is on the Hobby plan and has no payment method attached. Vercel's documentation says a Hobby team that exceeds its included usage can be paused; it does not describe automatic overage charges for Hobby.

## 7. The first deployment

The site address (for example `https://your-project.vercel.app`) is only known after Vercel creates the project.

1. Create the project and, if it asks you to deploy now, let it. The API answers with a configuration error until `SITE_URL` is correct.
2. Set `SITE_URL` to the exact address Vercel gave you (https, no trailing slash, no path), add that hostname to the Turnstile widget if needed, then Redeploy.
3. Set the bucket's CORS rule for that address (`docs/TIGRIS-SETUP.md` section 4).
4. If you later add your own domain, add it to Vercel, change `SITE_URL` to it, add it to the Turnstile widget and to the bucket's CORS rule, and redeploy.

## 8. Sign in as administrator

Open `https://your-site/admin` (the small "অ্যাডমিন" link in the footer goes there) and sign in with the account you created in step 5.
Students never see a login button. There is no way to create an administrator from the website.

## 9. Checks after the first deployment (do not skip)

These cover the parts that could not be tested from the build environment. Do them in this order.

| # | Check | Expected result |
|---|---|---|
| 1 | Open `/api/config` | JSON with `captcha.mode` equal to `turnstile`, no secrets |
| 2 | Open `/`, `/login`, `/register` in a private window | Home shows notes at once. The other two show "page not found". No login or registration button anywhere |
| 3 | `/admin`, sign in | Dashboard. A wrong password gives a clear message. Sign out closes the admin APIs (open `/api/admin/overview`: 401) |
| 4 | Admin, Status page | Database "connected", no red warnings (a red "Turnstile" warning means the keys are missing) |
| 5 | Admin, Upload: a small PDF | Progress bar reaches 100% and the note is Pending. If the browser reports CORS, read `docs/TIGRIS-SETUP.md` section 4 |
| 6 | Open that note's address as a visitor | "Note not found" (Pending notes are invisible) |
| 7 | Admin: Approve and publish | The note appears on the public pages |
| 8 | Visitor: open the note | The viewer shows the PDF; page buttons, zoom, fit width, fit page and fullscreen work; there is no Download or Print button; the message "Read your Physics Notes online. PDF downloads are not available." is shown |
| 9 | Browser developer tools, Network, while reading | Only `/api/pdf/...` requests, all `206`, each answer at most 1 MB, and **no request to `t3.storage.dev`** |
| 10 | Open an `/api/pdf/...` address in a new tab, and open `https://YOUR-BUCKET.t3.storage.dev/<key>` | The first is refused (403), the second is access-denied. Neither shows the PDF |
| 11 | Report a mistake (with a screenshot), send a note request, a suggestion, a removal request, and vote | The Turnstile widget appears and passes; everything shows in the admin area; the screenshot opens there |
| 12 | Admin: Unpublish the note, then reload the open viewer in another tab | The note is gone; the old reading link no longer works |
| 13 | Leave the site alone for 10 minutes, then open it | First page is slightly slower while Neon wakes, then normal |

## 10. Keeping it free

- Do not attach a payment method to Vercel, Neon or Tigris unless you decide to. See `docs/FREE-TIER-LIMITATIONS.md` for what happens at each limit.
- **Every PDF view now passes through the API** (the viewer fetches the file in pieces). That uses Vercel function invocations and data transfer and Tigris reads;
  `docs/FREE-TIER-LIMITATIONS.md` section 3A gives the arithmetic; Vercel's 10 GB Fast Origin Transfer is likely to be the first allowance a busy library reaches. Look at the three usage dashboards once a month.
- Do not add cron jobs, uptime pingers or "keep awake" services. They are not needed and would only burn Neon compute hours.

## 11. Updating the site later

1. Change the code, run `npm test` and `npm run typecheck`.
2. Add a new migration file (`server/migrations/0005_something.sql`) for any database change. Never edit an applied one.
3. Take `npm run backup:db`, then run `npm run migrate` against Neon **before** the new code goes live if the code needs the new columns.
4. Push to Git, or run `npx vercel --prod`.

## 12. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Every API call returns 503 `not_configured` | Some environment variables are missing or malformed. Vercel, then Logs, shows "Missing or invalid environment variables: ..." with the NAMES only |
| Forms say "this form is not switched on yet" and the status page shows a red Turnstile warning | `TURNSTILE_SITE_KEY` or `TURNSTILE_SECRET_KEY` is missing |
| Forms say the security check could not be loaded | The visitor's network blocks `challenges.cloudflare.com`, or the hostname is not in the Turnstile widget |
| Admin sign-in seems to work but you are signed out on the next page | `SITE_URL` does not match the address in the browser |
| Admin sign-in or any write fails with HTTP 403 `bad_origin` | The address in the browser is not `SITE_URL` and not listed in `TRUSTED_ORIGINS` |
| A migrated administrator cannot sign in | They have no password yet: `npm run admin -- password <email>` |
| The viewer says the note cannot be opened | The note is not Published, or the reading link was refused. Reload the page; check the status page for storage errors |
| The viewer is blank and the console shows a Content-Security-Policy error | The CSP in `vercel.json` was edited, or a browser extension interferes. PDF.js needs `worker-src blob:` and `'wasm-unsafe-eval'` |
| A page shows "database is waking, try again" | Neon was asleep and did not answer within about 3 seconds of retries. Reload once. If it keeps happening, check Neon's status and whether the monthly compute allowance is used up |
| Admin upload fails at 100% | Tigris CORS or the signed headers. See `docs/TIGRIS-SETUP.md` |
| Admin upload over 4.4 MB works but is slow | The browser could not reach Tigris directly and used the fallback relay, limited to about 4.4 MB by Vercel |
| Build fails on `.js` imports | The API uses explicit `.js` import endings. Do not change `"type": "module"` or the Node version (22.x) |
