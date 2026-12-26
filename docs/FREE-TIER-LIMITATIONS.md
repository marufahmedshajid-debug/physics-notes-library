# Free-tier limitations report

Figures come from the providers' own pages, read on 19 and 20 December 2026 (Vercel's transfer and invocation figures were read again on 25 December 2026). **No provider promises these terms for ever, and none of them guarantees unlimited availability.** Plans, limits and
policies change, and Dropbox's acquisition of Tigris (completed, according to Tigris, on 17 November 2026) is a reminder that ownership changes too. Re-read each provider's pricing page before you rely on this, and again every few months.

## 1. Your ten key requirements, one by one

| # | Requirement | Verdict |
|---|---|---|
| 1 | Usable after 30 days or more with no visitors | **Expected to hold, not observed.** Neon says Free projects are not paused for inactivity and wake on the next query. I found no inactivity-deletion rule for Tigris or Vercel Hobby on the pages read, but I did not find a page that rules one out either. Look at each dashboard after a long quiet spell |
| 2 | No manual database activation after 7 days | **Holds according to Neon's documentation.** Nothing to resume by hand. Not observed on a real Neon project |
| 3 | Use Neon's automatic sleep and wake-up | Done. The compute suspends after 5 minutes, which Neon says cannot be changed on Free |
| 4 | The database wakes when a request arrives | Done in code (retries, one cheap check after idle). Tested against a simulated wake-up only |
| 5 | No fake keep-alive, artificial traffic or scheduled queries | Done. Tests prove there are no timers, cron jobs or idle database connections |
| 6 | No Supabase | Done |
| 7 | No mandatory paid service | **True today.** Each service has a free plan that covers this project's design. **But** public reading goes through Vercel, so heavy reading can reach a Hobby allowance (section 3A). See section 3 for the other limits |
| 8 | No payment method for initial setup | Neon and Tigris: their pages say no card is needed to start. Vercel Hobby: the pages read do not say whether sign-up asks for a card. Check at sign-up |
| 9 | Prevent unexpected billing | The project never upgrades a plan or enables an overage. Section 4 lists where a charge **could** come from if you add a card |
| 10 | Identify limits that could break these requirements | Sections 2 and 3 |

## 2. A limit that can matter: Neon compute hours

(The other one is Vercel's transfer allowance, which public PDF reading uses; see section 3A.)

Neon's Free plan gives each project 100 compute-hours a month (a "CU-hour" is compute size multiplied by hours running; the smallest compute is 0.25 CU). A compute that has nothing to do suspends after 5 minutes and uses nothing while suspended.

My own arithmetic from those figures (not a Neon statement), assuming the smallest compute:

- Awake all month at 0.25 CU would use about 180 CU-hours, which is more than the allowance. The allowance covers about 400 hours of awake time, a little over half the month.
- Each isolated visit wakes the database and keeps it awake for at least the 5-minute idle period, which costs about 0.02 CU-hours. Roughly **4,800 visits a month that are each more than 5 minutes apart** would use the whole allowance. Visits that arrive close together share one awake period and cost far less.

For a student notes library this is probably comfortable, but not guaranteed. A steady trickle of requests around the clock (including bots and crawlers) keeps the compute awake and burns the allowance fast.

When the allowance is gone, Neon says the compute is **suspended until the next billing period**, and the site shows its "database unavailable" message until then, unless you upgrade. Nothing in this project upgrades for you.

What helps, in order of usefulness:

1. Watch Neon's usage page each month (section 5).
2. Turn on Vercel's free firewall and bot protections if your dashboard offers them, and keep Turnstile on for forms.
3. A possible future improvement, **not implemented**: let Vercel's CDN cache the public, non-personal API replies (years, subjects, chapters, the home page) for a minute or two, so repeated browsing does not wake or use the database. This trades freshness (a newly published note takes about that long to appear) and relies on Vercel's caching rules, which were not tested here.

## 3. Provider by provider

### Neon (database)

| Item | Free plan, as read |
|---|---|
| Card to start | Not required |
| Compute | 100 CU-hours per project per month; scale to zero after 5 minutes (cannot be disabled on Free); can scale up to 2 CU while active |
| Storage | **Neon's own pages disagree:** 1 GB per project on FAQ pages dated November and December 2026; 0.5 GB on two other pages. Plan for 0.5 GB. This project keeps `NEON_STORAGE_LIMIT_MB=512` as the warning ceiling |
| Network transfer | 5 GB per project per month |
| Branches | 10 per project |
| Instant restore | 6 hours (one Neon page) |
| At the limit | Compute and transfer: suspended until the next billing period. Storage: operations restricted |
| Regions | Some Azure regions no longer accept new projects and inactive Free projects in them may be deleted. Use an AWS region |
| Paid plans | Launch is pay-as-you-go ($0.106 per CU-hour and $0.35 per GB-month, per Neon). Not needed. Do not add a card |

### Tigris (PDF storage)

| Item | Free tier, as read |
|---|---|
| Card to start | Not required |
| Storage | 5 GB (the status page warns at 70% and 90% of `TIGRIS_STORAGE_LIMIT_MB`, default 4500 MB; uploads stop at that ceiling) |
| Writes, copies, posts, lists | 10,000 a month |
| Reads and other requests | 100,000 a month. Every piece the viewer fetches is one read (section 3A) |
| Egress | Free |
| At the limit | **Not stated clearly in what I read** for an account with no payment method. Billing is usage-based, so with a card on file assume overage is charged |
| Unverified | CORS on private buckets with presigned links, response-header overrides for the file name. See `docs/TIGRIS-SETUP.md` |

Rough capacity: at an average of 1 to 3 MB per question PDF, 4.5 GB holds on the order of 1,500 to 4,500 PDFs. Clean scanned PDFs are larger; check your own average.

### Vercel Hobby (website and API)

| Item | Hobby plan, as read |
|---|---|
| Use | **Non-commercial, personal use only.** Commercial use needs Pro |
| Card | The pages read do not say |
| Over a limit | Vercel's page says you generally have to wait until 30 days have passed before using that feature again. It does not describe automatic overage charges for Hobby |
| Function invocations | 1,000,000 included per month (one per API call, **and one per PDF piece**) |
| Fast Origin Transfer | 10 GB included per month. Vercel defines it as data sent between its CDN and Vercel Functions, counted on both the request and the response. **PDF pieces are function responses, so they count here** |
| Fast Data Transfer | First 100 GB per month (data between Vercel's CDN and the visitor's device). PDF pieces count here too |
| CDN requests | 1,000,000 per month |
| Active CPU / memory | 4 CPU-hours and 360 GB-hours per month |
| Pause rule | Vercel says it can pause a Hobby team that exceeds its included usage |
| Request body | 4.5 MB for a function. A public-beta opt-in raises it to 20 MiB on the Node.js runtime (used only by the upload fallback) |
| Function duration | The documentation pages conflict on the Hobby maximum. This project sets 30 seconds, which is the lowest figure quoted |
| Source upload by CLI | 100 MB on Hobby |
| Regions | Default function region is Washington, D.C. A project-level region setting exists; one older guide says Hobby cannot choose. Check your dashboard |

### 3A. What reading a PDF costs (this is the main change from the earlier version)

Before, a visitor's browser fetched the file straight from storage. Now the file is **streamed through the website's own API**, piece by piece, because that is what keeps the storage address and any download route out of reach. Each view therefore uses Vercel and Tigris resources.

What was **measured** (real Chrome, local test server, default 1 MB piece cap): a 4.65 MB, 16-page, scan-like PDF took **5 pieces and the whole file** to open; a 3-page, 2.5 KB PDF took **1 piece**.
PDF.js often reads most of a scanned file when it opens it, so budget for "one view ≈ one whole file".

My own arithmetic from those figures and the allowances above (not provider statements; compression is ignored because PDFs hardly compress):

| Allowance | Whole-file views it allows per month |
|---|---|
| Vercel Fast Origin Transfer, 10 GB | about 2,100 views of a 4.65 MB file; about 10,000 views of a 1 MB file |
| Vercel Fast Data Transfer, 100 GB | about 21,000 views of a 4.65 MB file |
| Tigris reads, 100,000 | about 20,000 views of a 4.65 MB file (5 reads each); about 100,000 views of a small file |
| Vercel function invocations, 1,000,000 | not the first limit: each view also needs a handful of API calls, so roughly 100,000 or more views |

So **Fast Origin Transfer (10 GB) is likely to be the first allowance a busy library meets**, ahead of everything else. Whether Vercel meters a streamed function response exactly this way was not tested on a real Vercel project; check the Usage page after the first busy week.

What helps: compress scanned PDFs before upload (a 1 MB file allows five times as many views as a 5 MB one), keep an eye on the Vercel Usage page, and keep Turnstile and the viewing rate limit (300 views an hour per visitor address) switched on. The site counts one view per visitor address per note per hour, so repeated page loads do not inflate the numbers shown, but they **do** still use transfer.
If Vercel pauses the project at the limit, reading stops until the next period; the admin area and the data stay safe. The options then are the ones in section 6.

### Other services

- **Cloudflare Turnstile** (spam check on the public forms and the first vote): free to use according to Cloudflare, but **required by this version in production**: without the two keys the forms answer "captcha not configured" (503) rather than run unprotected. Its terms and limits were not re-read for this report, and the widget was never run against Cloudflare from the build environment.
- There is no e-mail service any more. The earlier optional Resend integration was removed together with student accounts.

## 4. Where an unexpected charge could come from

| Provider | How |
|---|---|
| Neon | You upgrade, or add a card and exceed the Free allowances on a plan that bills. On Free without a card, the stated consequence is suspension, not a bill |
| Tigris | Usage past the free allowances while a payment method is on file (usage-based billing) |
| Vercel | Upgrading to Pro. Hobby is described as pausing rather than billing |
| This project | Nothing. There is no code path that changes a plan, enables an overage or calls a paid API. A test checks that the only hosts the server contacts are Tigris, Neon and Cloudflare Turnstile |

## 5. Manual checks (the site cannot read provider usage by itself)

The Admin Status page shows what the site can measure itself: whether the database answers and how fast, database size, the bytes of PDFs it has recorded, counts of PDFs and administrators, and Vercel's own build information. It does **not** read Neon compute hours,
Tigris request counts or Vercel usage, because no usage API was used (`providerMetrics` is `null` on purpose), and it says so on the page. Once a month, open:

| Dashboard | Look at |
|---|---|
| https://console.neon.tech | Project usage: compute hours, storage, network transfer |
| https://console.storage.dev | Usage: storage and request counts |
| https://vercel.com/dashboard | Usage: **Fast Origin Transfer**, Fast Data Transfer, function invocations, build minutes |

Set a reminder. Do it more often after announcing the site to a large group of students.

## 6. What "genuinely free" means here

It means: free today, with no card, within these allowances, with the consequence of going over being a pause rather than a bill (Neon, Vercel) or an unclear outcome (Tigris). It does not mean free for ever or without a ceiling.
If the site grows beyond the allowances, the honest options are to reduce use (smaller PDFs, caching), wait for the next month, or choose to pay. That decision is yours alone.
