# Security and test report (version 3.0.0)

Written 25 December 2026. It lists what was tested, how, what passed, and what could **not** be tested from the build environment.
**Nothing here was run against Neon, Tigris, Vercel or Cloudflare Turnstile**, because the build environment had no network access to them (and none to the npm registry). Nothing was deployed.
A test is reported as passed only if it was executed; everything else is listed as not run.

## 1. What was run, and the result

| Run | Result |
|---|---|
| Server type check (`tsc -p server/tsconfig.check.json`, source and tests) | **0 errors** |
| Automated server tests, `node --test` against a real local PostgreSQL 16, including the test that really stops and restarts PostgreSQL | **112 tests in 25 suites: 112 passed, 0 failed, 0 skipped** |
| Real Google Chrome (phone 390x844 and desktop 1280x900), against this project's real API code on a local PostgreSQL and a fake storage server, Turnstile switched off, piece cap 64 KiB | **39 steps passed, 0 failed, no browser console or page errors** (details in section 3) |
| Front-end bundle (esbuild + Tailwind) | Builds, 0 errors |
| Rough front-end type check with hand-written stand-in type declarations | Only messages caused by the stand-ins themselves remained (see "not run") |
| Real `npm install`, real `vite build`, complete front-end type check | **Not run** (no network, so `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `lucide-react`, `@types/react`, `@neondatabase/serverless` were not installed here) |
| Deployment, live site test, Turnstile widget, Neon, Tigris, Vercel limits | **Not run** |

You can repeat the server part yourself: see section 7.

## 2. Which parts are real and which are stand-ins

| Real | Stand-in (used because the real thing was unreachable) |
|---|---|
| The whole API code: routing, guards, validation, services, storage client, migrations, backup tools, admin sign-in | A **hand-written PostgreSQL protocol client** (`server/test/pgwire.ts`, test code only) replaces the Neon serverless driver. **The Neon driver and its WebSocket path were not exercised** |
| A real PostgreSQL 16 server on the test machine; the real SQL migrations | **FakeS3** (`server/test/fake-s3.ts`) is a local server that checks signatures, content types and expiry. It stands in for Tigris. **Real Tigris acceptance of the signatures, CORS and its behaviour past the free quota were not tested** |
| The AWS Signature V4 code, checked against the example in AWS's documentation | **Turnstile** is skipped in the browser test (development mode). The server-side failing-closed rules are tested; the widget and Cloudflare's verification call were never run |
| Database sleep and wake: the local server was refused, killed mid-connection, and stopped and started with real pauses | **Neon's own suspend and resume** is simulated this way, not observed |
| Real Google Chrome driving the real built pages and real PDF.js | The page code was bundled with esbuild, not Vite, and the `lucide-react` icons were replaced by look-alikes. The browser test script is not part of the download |

No test touches the internet. No real credential was used or written anywhere.

## 3. The update prompt's checks, one by one

"Test" names refer to the numbered tests in `server/test/*.test.ts`; "Chrome" means the 39-step browser run.

| # | Required check | Evidence | Result |
|---|---|---|---|
| 1 | The website opens without login | Chrome: home opens at once, no login, register or account wording or control; pdf test 9 (a published PDF opens for anyone) | Pass |
| 2 | Academic years, subjects, chapters and questions can be browsed | Chrome: Year, Subject, Chapter, Question lists show only published notes; search; taxonomy and search suite | Pass |
| 3 | PDFs can be read online | Chrome: a 16-page, 4.65 MB PDF renders (canvas pixels checked); pdf test 9 | Pass |
| 4 | No Download or Print control exists | Chrome: no Download or Print control or download link on the reading page; policy test 20.2 scans the source; print view hides the viewer and shows a notice | Pass |
| 5 | Direct storage URLs do not work | pdf test 15 (no route, no storage link, private bucket) and test 9 (answers never reveal the location); Chrome: no storage host appears in the page or in any request, unsigned reads of the bucket and its listing are refused (401/403) | Pass against FakeS3 only; **repeat on real Tigris** (`docs/DEPLOYMENT.md` section 9, check 10) |
| 6 | Student registration and login routes no longer exist | Students-have-no-accounts tests 1 to 3 (no route in the route table, old endpoints answer 404, no student table or column); policy tests 20.1, 20.3, 20.4; Chrome: `/login`, `/register`, `/profile`, `/reset-password`, `/my-*` show no form and student API routes answer 404 or 405 | Pass |
| 7 | Administrator login works | Auth tests 4 to 13 (cookie flags, hashing, wrong-password sameness, logout, expiry, disabling, password change, rate limit, CSRF, `__Host-` cookie in production); Chrome 7a to 7d | Pass |
| 8 | The admin dashboard is protected | Admin-routes tests 14 and 15 (every route under `/api/admin` answers 401 to a visitor; admin data is not reachable through public routes); Chrome: visitor gets 401 on 7 admin routes | Pass |
| 9 | Admin can upload and publish PDFs | pdf tests 6 and 7 (upload, replacement), upload and relay-limit suites; Chrome 9a to 9c: upload, Pending and not public, preview, approve, publish, unpublish | Pass |
| 10 | Pending and rejected PDFs stay private | pdf tests 8 and 14; Chrome: Pending and Rejected notes answer 404 for detail and for the viewer | Pass |
| 11 | Public mistake reports, note requests and suggestions work | Community tests 1 to 10 and 11, 16, 17; Chrome: report with screenshot and text (stored in the private bucket), empty report refused, note request (chapter required), suggestion, removal-request form; admin sees the text and the screenshot | Pass |
| 12 | Anonymous voting works and duplicates are prevented | Community tests 12 to 15 (cookie, keyed hash only, database primary key, six simultaneous votes count once, rate limit); Chrome: vote, withdraw, re-vote, remembered after reload, duplicate PUTs count once, a second browser adds one | Pass. A person who clears cookies can vote again (limited by Turnstile and the rate limit) |
| 13 | The viewer works on mobile and desktop | Chrome only (phone 390 px and desktop 1280 px); screenshots inspected | Pass (one Chrome engine; other browsers and real phones not tried) |
| 14 | Page navigation, zoom and fullscreen work | Chrome only: next, previous, jump to page 12, zoom in and out, fit width, fit page, fullscreen on and off, last page draws | Pass |
| 15 | Range requests work | pdf test 10 (Range required, bad ranges refused, piece size capped, headers forbid saving); Chrome: every reading request carried `Range` and got a 206 of at most 64 KiB; a request without `Range` gets 416 | Pass |
| 16 | Backup and restore work | Backup suites: PDFs, metadata, screenshots and the public submissions are exported, verified against checksums, restored; damaged and missing backup files are refused | Pass against the stand-in bucket. **Real `pg_dump`/`pg_restore` and Neon were not run** |
| 17 | Unit, integration and security tests | The 112 tests above (section 4 groups them) | Pass |
| 18 | Production build | esbuild bundle builds. **The real `vite build` was not run** | Partly: not the real build |

## 4. What the 112 tests cover

| Group | Tests | Covers |
|---|---|---|
| Students have no accounts | 3 | No registration, login, profile, reset, session or "me" route; old endpoints answer 404; no student table or column |
| Administrator sign-in | 10 | Login, scrypt hash and hashed session, uniform failure answers, logout, session age and idle limits, disabling, password change and policy, rate limits, CSRF, `__Host-` cookie |
| Admin routes locked | 2 | Every `/api/admin` route is admin-only (read from the router's own table); no admin data through public routes |
| Public reading | 10 | Pending and approved private, published opens for anyone, Range required and capped, direct navigation refused, links expire and cannot be forged, unpublish stops reading at once, removed and rejected never served, no download route or counter or storage link, one view counted per hour, rate limit |
| Upload and replacement | 9 | Private upload left Pending, checks (size, `%PDF-`, trailer, checksum, duplicates), signed-upload scope, relay fallback and its size limit, safe replacement, abandoned uploads |
| Public reports and screenshots | 10 | Needs text or a picture and Turnstile, honeypot, admin review, rate limit, two-step screenshot upload, real PNG, JPEG, WebP only, size limits, daily ceilings, deleting a report removes its picture |
| Requests, votes, suggestions | 7 | No account needed, anonymous voting, keyed hash only, duplicates impossible even simultaneously, rate limits |
| Turnstile | 2 | Production without keys refuses every public form; if Cloudflare cannot be reached the form is refused |
| Taxonomy, search, removal requests, status page | 6 | Years, subjects, chapters, SQL-injection-safe search, removal requests, status warnings |
| Migrations | 8 | Only additive files before `0004`; fresh install; edited applied file refused; failing file rolled back; **upgrade of a previous-version database** (guard refuses without confirmation, nothing lost, administrators copied, votes converted, every note, PDF record, report, request, vote and audit entry kept) |
| Backup and restore | 8 | PDFs and metadata, damaged or missing files, public submissions and screenshots |
| Policy and source checks | 22 | Free-tier stack only, allowed outbound hosts, no cron or paid feature, `.env.example` complete and secret-free, no secret in the front end, no authentication library or student code left, no download or print control, no download or login wording in the page's title and description, no keep-alive |
| Database wake-up and retries | 13 | Simulated Neon cold start, retry rules (a write is never sent twice), real stop and restart of PostgreSQL |
| Signing | 2 | AWS SigV4 example; changed headers change the signature |

## 5. The browser run (39 steps)

Real Chrome, phone and desktop, against the real API code on stand-ins, with a 16-page 4.65 MB PDF and a 64 KiB piece cap.
It found and fixed problems in my own test script (a wrong assumption about how much of a file PDF.js reads, a forbidden header, a duplicate upload, two routes that do not exist) and none in the site after the last rebuild.
Besides the items in section 3 it checked: no horizontal scrolling on 9 pages at 390 px; right-click blocked over the viewer; a stale reading link stops after unpublishing; all admin pages render; the dashboard shows no student or download numbers; `/admin/users` is gone; the session cookie is `HttpOnly` and `SameSite=Strict` and unreadable by script; password change ends the old password; logout closes the admin API.
Chrome also tried to contact Google's account service in the background; that is the browser, not this site, and the environment refused it.

**Measured with the default 1 MB piece cap** (separate run): opening the 4.65 MB PDF took 5 pieces, which is the whole file; a 3-page 2.5 KB PDF took 1 piece. At the 64 KiB cap used in the test, opening the large file fetched about 4,205 KiB of 4,652 KiB in 66 pieces. PDF.js reads much of a scan-like file when it opens it; this is why `docs/FREE-TIER-LIMITATIONS.md` section 3A treats one view as about one whole file.

## 6. Other security properties checked by tests

| Area | What is checked |
|---|---|
| Authorization | The administrator row is read from the database on every request, so disabling an account or changing a password ends sessions at once. Nothing the browser sends decides who is an administrator |
| CSRF | A state-changing request with a foreign or missing `Origin` is refused (403) |
| Passwords | scrypt (N=32768, r=8, p=1), a 12-character minimum, a constant-time check against a dummy hash for unknown e-mails; session tokens stored only as SHA-256 |
| Rate limits | Admin login (per address and per e-mail), viewing, reports, requests, suggestions, removal requests, votes, screenshots. Counters are in PostgreSQL |
| Anonymous data | No IP address is stored with a vote. Voter codes are keyed hashes. Reports and requests store no reporter identity |
| Injection | Search is safe against SQL injection and wildcard input; queries are parameterised; NUL and control characters in bodies and parameters are rejected or stripped |
| Upload safety | Signed upload links accept only the content type and size they were issued for. The server checks the `%PDF-` header, `%%EOF` trailer, size and SHA-256. Screenshots must be real PNG, JPEG or WebP (magic bytes and end markers), never SVG, GIF or HTML |
| Reading | Every piece re-checks that the note is published. Pieces are capped, `Range` is required, navigations are refused by their `Sec-Fetch` headers, and the answer carries `Content-Disposition: inline`, `Cache-Control: private, no-store`, `Cross-Origin-Resource-Policy: same-origin` and a locked-down Content-Security-Policy |
| Errors | Missing settings are reported by name only, never by value. A database failure returns a short message with no internals |
| Outbound calls | The server code can contact only Tigris, Neon (through the driver) and Cloudflare Turnstile |
| No keep-alive | A static check finds no timers, cron configuration or scheduled work. Another test proves no database connection is opened while nobody visits |
| Migrations | Re-running changes nothing. An edited applied file is refused. A failing file is rolled back completely. `0004` refuses without confirmation |

## 7. Checks you should do yourself after deploying

`docs/DEPLOYMENT.md` section 9 lists 13 checks to run on the live site. The most important:

| Check | How |
|---|---|
| The bucket is private | Open `https://YOUR-BUCKET.t3.storage.dev/<key>` without a signature. Expect access denied, not the PDF |
| Cookies | Developer tools, Application, Cookies: `__Host-pn_admin` must be `HttpOnly`, `Secure`, `SameSite=Strict` |
| Visitors and admin APIs | Open `/api/admin/overview` while signed out. Expect 401 |
| Reading | Open a published note on a phone and a computer; page buttons, zoom, fit and fullscreen work; there is no Download or Print button |
| Turnstile | Send a report and a first vote on the live site; both succeed; with a wrong site key they must fail |
| Upload from the browser | Upload a PDF as admin. If the bucket's CORS blocks it, the relay fallback is used (`docs/TIGRIS-SETUP.md`) |
| Security headers | Look at the response headers (`Content-Security-Policy`, `X-Frame-Options`, `Strict-Transport-Security`). Watch the browser console for blocked requests |
| Vercel usage | After the first busy week, read Fast Origin Transfer on the Usage page (`docs/FREE-TIER-LIMITATIONS.md` section 3A) |

To reproduce the automated tests:

```
bash server/test/test-postgres.sh start     # needs PostgreSQL 16 programs
npm test
bash server/test/test-postgres.sh stop
```

The test that really stops and starts the PostgreSQL server runs only when `TEST_PG_STOP_CMD` and `TEST_PG_START_CMD` are set (otherwise it is reported as skipped, so it cannot disturb a database you care about):

```
TEST_PG_STOP_CMD="bash server/test/test-postgres.sh stop" TEST_PG_START_CMD="bash server/test/test-postgres.sh start" npm test
```

## 8. Known limits and residual risks

1. **No absolute copy protection.** Anyone who can read a page can photograph or screenshot it, use developer tools, or script the same Range requests the viewer sends. The design removes the download button, every download route and every storage address, and slows bulk copying with rate limits and short reading links. It does not make copying impossible, and this site does not claim it does.
2. **Reading costs resources.** Every view streams through Vercel and reads from Tigris. See `docs/FREE-TIER-LIMITATIONS.md` section 3A. Vercel can pause a Hobby project that exceeds its allowance.
3. **A reading link is a bearer link.** For up to `VIEW_TOKEN_TTL_SECONDS` (15 minutes by default) whoever holds the link can read that note, but only while it is published, only in pieces, and not by opening it as a page. Unpublishing stops the very next piece.
4. **Votes and devices.** A device is a browser cookie. Clearing cookies allows another vote from the same person; Turnstile on the first vote and the per-address rate limit are the limits.
5. **Turnstile is required in production** and its widget was never run. If Cloudflare is down or the keys are wrong, public forms refuse rather than open (tested), so verify the keys on the live site.
6. **Administrators' passwords.** The earlier version's password hashes were not carried over; each administrator needs `npm run admin -- password <email>` once. A weak or reused password is the biggest remaining risk to the admin area. There is no second factor.
7. **Real services not tested.** Neon, Tigris (including CORS on presigned private-bucket uploads), Vercel (function limits and metering of streamed responses) and Turnstile were never contacted. The real `vite build` and a full front-end type check were not run.
8. **Rate-limit tables grow.** Old rows are cleaned up opportunistically on later requests; the rows are tiny.
9. **Denial of service.** Rate limits slow abuse, but the free plans have fixed allowances that a determined attacker can use up (`docs/FREE-TIER-LIMITATIONS.md`). Vercel's firewall features and Turnstile help.
10. **Penetration testing by a person was not done.**
