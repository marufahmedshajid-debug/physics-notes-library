# Administrator accounts and sign-in

Students have no accounts. The only sign-in on the site is the administrator's, at `/admin`. It is a small module written for this project
(`server/src/auth/`), not a library, and it is separate from everything the public can reach.

## 1. How it works

| Part | Behaviour |
|---|---|
| Accounts | Table `admins` (email, name, password hash, disabled flag). There is **no registration page and no "forgot password" e-mail**: nobody can create or take over an account through the website |
| Passwords | 12 to 128 characters, not the e-mail address, scrypt (N=2^15, r=8, p=1, 64-byte key, random salt, Unicode-normalised). Only the hash is stored |
| Session | A random 256-bit value in an `HttpOnly`, `SameSite=Strict` cookie (`__Host-pn_admin` in production, so it is also `Secure` and path-locked; `pn_admin` on localhost). The database stores only its SHA-256 |
| Lifetime | `ADMIN_SESSION_DAYS` (default 7), and a session unused for 24 hours ends |
| Every request | The admin row is read again. Disabling an account ends its open sessions at once |
| Login limits | 30 attempts per 15 minutes per address and 10 per 15 minutes per e-mail (a success clears the e-mail counter). An unknown e-mail takes as long as a known one and gets the same message |
| CSRF | Every non-GET request must carry the site's own `Origin`; the cookie is `SameSite=Strict` as a second layer |
| Admin API | Every route under `/api/admin/` is admin-only. A test reads the router's own table and calls each of them as a visitor (expects 401) |

Routes: `GET /api/admin-auth/me`, `POST /api/admin-auth/login`, `POST /api/admin-auth/logout`, `POST /api/admin/account/password`.

## 2. Managing accounts

All with the **direct** Neon string in `DATABASE_URL_UNPOOLED` (see `docs/BACKUP-RESTORE.md` section 1 for loading `.env`):

```
npm run admin -- list
npm run admin -- create you@example.com "Your Name"     # asks for the password; typed text is hidden (or pipe it on stdin)
npm run admin -- password you@example.com               # new password; signs that administrator out everywhere
npm run admin -- disable you@example.com                # cannot sign in; open sessions end at once
npm run admin -- enable you@example.com
```

An administrator can also change their own password at `/admin/account` (needs the current one; other devices are signed out).

## 3. If you are upgrading from the version with student accounts

Migration `0003` copies the old administrators (`role = 'admin'` in the old `"user"` table) into `admins` **without a password**, because Better Auth's
password hashes are not carried over. After migrating, run once for each of them:

```
npm run admin -- password you@example.com
```

Until then they cannot sign in. Migration `0004` refuses to run if any administrator is missing from `admins`.

## 4. If you lose the only administrator password

Run `npm run admin -- password <email>` from any computer that has the direct Neon string. Whoever holds that string (and the Neon console) can always do this, which is intended.

## 5. Not provided, on purpose

Self-service password reset by e-mail, two-factor sign-in, sign-in with Google, and more than one role. Each can be added later, but each also adds an attack surface to the one door that matters.
Use a long, unique password. Anyone who can read the Neon database can read the password hashes (scrypt makes guessing slow, not impossible); backups made with `pg_dump` contain them, so keep them private.
