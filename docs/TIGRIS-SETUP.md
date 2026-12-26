# Tigris object storage setup (private bucket)

PDF files and report screenshots live in a **private** Tigris bucket. The browser **never** receives a storage address or a signed storage link for reading:
visitors read through the site's own API, which checks that the note is Published and fetches each piece of the file with the server's key.
The only direct browser-to-Tigris traffic is the **administrator's upload** (a signed upload link), which is why CORS is still needed (section 4).

Figures were read from Tigris's own pages on 19 to 20 December 2026. Check them again when you sign up.

## 1. What the free tier is, and what is not known

| Item | Free allowance read from Tigris |
|---|---|
| Storage | 5 GB |
| Writes, copies, posts, lists (Class A) | 10,000 per month |
| Reads and other requests (Class B) | 100,000 per month |
| Egress (data leaving Tigris) | Free |
| Card to start | Not required ("No credit card required to get started") |

Two things the documentation read for this guide does **not** state clearly, so they are unverified:

- What happens to a bucket that goes over the free allowance **when no payment method is on file** (blocked, throttled, or something else).
- Whether any overage is charged automatically when a card **is** on file. Billing is usage-based, so assume yes.

So: do not add a payment method. The site refuses new uploads (HTTP 507 `storage_full`) when the storage it has recorded would pass
`TIGRIS_STORAGE_LIMIT_MB` (default 4500 MB, below the 5 GB allowance); screenshots count. The site cannot read Tigris request counts; look at Dashboard, then Usage, in the Tigris console now and then.

**Reading uses Class B requests.** Each piece the viewer fetches is one read from Tigris. **Measured** in a real Chrome against the local test server with the default `PDF_MAX_RANGE_KB=1024`: a 4.65 MB, 16-page, scan-like PDF took 5 pieces (the whole file) to open, and a 3-page, 2.5 KB PDF took 1 piece.
These are local measurements of the website's own requests, not Tigris figures; the number depends on how the PDF is built, because PDF.js often reads most of a scanned file when it opens it. See `docs/FREE-TIER-LIMITATIONS.md` section 3A.

Also note: Dropbox announced that it completed its acquisition of Tigris Data on 17 November 2026 and Tigris said nothing changes for customers. Read the current terms when you sign up.

## 2. Create the account and the bucket

1. Sign up at https://console.storage.dev.
2. Create a bucket. Choose a name nobody else would use (bucket names are global), for example `physics-notes-yourname-2027`.
3. Set access to **Private**. This is the setting that matters most. Never switch the bucket or any object to public. This is what makes "no direct storage URL" true.
4. Keep the standard storage class. Do not enable snapshots, forks or other extras you do not need.

## 3. Create an access key limited to that one bucket

1. In the console open Access Keys and create a key.
2. Scope it to this bucket only, with a role that can read, write and delete objects. Tigris documents these roles: Admin (everything, development only), Editor (read/write plus bucket administration), ReadWrite (read/write without bucket administration), ReadOnly.
   Use the narrowest one that is offered to you and still lets you upload and delete. `ReadWrite` is enough for this site if your console offers it; otherwise `Editor`. Never use Admin.
3. Tigris notes that a "standard" key has some default allowed operations (such as creating buckets) even with no bucket role. If the console or CLI offers an option to switch the default permissions off, do so.
4. Copy the key ID and the secret once. The secret is shown only at creation.
5. Put them into Vercel as `TIGRIS_ACCESS_KEY_ID` and `TIGRIS_SECRET_ACCESS_KEY`, and the bucket name as `TIGRIS_BUCKET`. Leave `TIGRIS_ENDPOINT=https://t3.storage.dev` and `TIGRIS_REGION=auto` as they are.

The keys exist only in server code. A test scans the website code for secret-shaped values and for the names of these variables.

## 4. Allow the administrator's browser to upload (CORS)

Why: the admin's browser uploads straight to Tigris with a signed upload link. Browsers block such cross-site requests unless the bucket says the site may make them.
Visitors do not need this: they never talk to Tigris.

Tigris offers the setting in its dashboard, in its CLI and through the AWS CLI. With the Tigris CLI (https://www.tigrisdata.com/docs/cli/buckets/set-cors/):

```
tigris buckets set-cors YOUR-BUCKET \
  --origins https://your-project.vercel.app \
  --methods PUT,HEAD \
  --headers '*' \
  --max-age 3600 \
  --override
```

Use your real site address (the same as `SITE_URL`). Never use `*` for origins on this bucket. If you add a custom domain, add it too. (`GET` is not needed any more.)

**Unverified, and important.** Tigris's page on CORS (https://www.tigrisdata.com/docs/buckets/cors/) talks about "owners of public buckets" specifying CORS rules. It does not say
either way whether the rules apply to requests that use a presigned link on a private bucket. This could not be tested from the build environment. Test it yourself:

```
curl -i -X OPTIONS \
  -H "Origin: https://your-project.vercel.app" \
  -H "Access-Control-Request-Method: PUT" \
  "<a signed upload link copied from the browser network panel>"
```

You want `access-control-allow-origin` with your site address in the reply. Then do check 5 in `docs/DEPLOYMENT.md`.

### If CORS does not work on a private bucket

Do not make the bucket public. The site falls back by itself: if the direct upload fails, the admin's browser sends the file through the site's own API.

| Problem | Fallback | Cost of the fallback |
|---|---|---|
| Admin uploads fail in the browser | The site automatically retries through its own API. Files up to 4.4 MB work with no setting | Vercel limits a function's request body to 4.5 MB |
| Same, and your PDFs are bigger | Set `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`. Vercel describes this as a public beta that raises the limit to 20 MiB; the site then relays up to about 19.5 MB. Read Vercel's current documentation first | Beta feature. Uses function time and memory |
| Larger files still | Make the PDF smaller (a clean scan at 150 to 200 dpi, grayscale, split per question as the library already intends) | Quality |

Visitors' screenshots go through the API in any case (the report form sends them to `/api/reports/:id/image`, at most `REPORT_IMAGE_MAX_KB`), so they need no CORS setting.

## 5. Things worth knowing

- There are **no signed read links** any more. A reading link (`/api/pdf/<token>`) points at this site, not at Tigris, and it only works from the viewer's own requests, in pieces, while the note is Published.
- The server reads from Tigris with its own key for every piece. Creating the upload link for the admin sends nothing to Tigris.
- Report screenshots are stored under `reports/<id>/...` in the same bucket, private like the PDFs, and are shown only to the signed-in administrator.
- Deleting a note or a report deletes its objects after the database change commits. A failed delete leaves an orphan object that is harmless (nobody can reach it) and is visible in the Tigris console.

## 6. Moving or restoring

PDF and screenshot backups go to your own computer, not into this bucket (see `docs/BACKUP-RESTORE.md`), so the free storage is not used twice.
If you ever create a new bucket, run `npm run restore:files -- <backup-folder>` with the new bucket's settings. It uploads only the files that are missing and checks each against the checksum or size stored in the database.
