# Deployment Guide — TWA Chennai (twachennai.org)

## Hosting Setup
- **Host:** DirectAdmin shared hosting (LiteSpeed), FTP + SSH access
- **Domain:** twachennai.org
- **Type:** Next.js **static export** (`output: 'export'` → `./out` folder)
- **Auto-deploy:** GitHub Actions uploads `./out` via FTP on every push to `main`

> **Why static?** This shared plan has **no Node.js runtime**, so the Next.js
> server, API routes, admin CMS, Prisma database and server-side Razorpay
> verification cannot run on it. Those were moved to `_disabled/` (preserved, not
> deleted — see `_disabled/README.md`). The public marketing site is exported to
> pure HTML/CSS/JS. Forms are delivered by **Web3Forms** (email); donations use a
> **Razorpay hosted Payment Page** (optional) plus an email pledge flow.

## GitHub Secrets Required
GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**

| Secret Name | Value | Where to get it |
|---|---|---|
| `FTP_SERVER` | Your FTP host (e.g. `ftp.twachennai.org` or the server IP) | DirectAdmin → FTP Management |
| `FTP_USERNAME` | Your FTP username | DirectAdmin → FTP Management |
| `FTP_PASSWORD` | Your FTP password | DirectAdmin → FTP Management |
| `FTP_SERVER_DIR` | Web root — usually `/public_html/` (see options below) | DirectAdmin |
| `WEB3FORMS_KEY` | Your Web3Forms access key | web3forms.com (free) |
| `GA_MEASUREMENT_ID` | `G-XXXXXXXXXX` | analytics.google.com |
| `RAZORPAY_PAYMENT_URL` | *(optional)* URL of a hosted Razorpay Payment Page | Razorpay Dashboard → Payment Pages |

If you omit `RAZORPAY_PAYMENT_URL`, the donate form simply shows the pledge-only
flow (no "Pay online" button) — that's fine.

### `FTP_SERVER_DIR` options
- Primary domain: **`/public_html/`**
- Addon/secondary domain on DirectAdmin: often **`/domains/twachennai.org/public_html/`**

If unsure, log in via FTP once with FileZilla and note the folder your existing
site files live in. That exact path is your `FTP_SERVER_DIR`.

## How Deployment Works
1. You push any change to the `main` branch.
2. GitHub Actions automatically:
   - `npm ci` — installs dependencies
   - `npm run build` — produces the static `/out` folder (with `NEXT_PUBLIC_*` values baked in)
   - Uploads only changed files to your host via FTP
3. Site is live within a couple of minutes.

## Local Development
```bash
npm install
cp .env.example .env.local   # then fill in your NEXT_PUBLIC_* values
npm run dev                  # http://localhost:3000 (pages only, no PHP API)
npm run build                # produces ./out
npm run local                # http://localhost:8080: ./out with the real PHP API (Journal, Blog Admin, UPI)
```
`npm run local` needs PHP 8 with `pdo_sqlite` (Laragon/XAMPP are found automatically, or set
`PHP_BIN`). On first run it writes local-only settings, mock connector tokens and a SQLite database
to `.local/` (git-ignored). Add a Blog Admin account with
`node scripts/local-server.mjs add-user <email> "<Full Name>" admin` (prints a one-time password).
Images uploaded locally go to `out/journal-media/uploads/` and disappear on the next build.

### Tests
```bash
npm run build && npm run build:sample
PHP_BIN=/path/to/php BROWSER_PATH=/path/to/chromium npm test
node scripts/site-audit.mjs --label after --runs 3     # links, SEO, axe, phone overflow, performance
node scripts/site-audit.mjs --compare before after
```

## Manual Deploy (fallback)
```bash
npm run build
```
Then upload the **contents of `/out`** (including the hidden `.htaccess`) to your
web root via FileZilla or DirectAdmin File Manager.

## What the `.htaccess` does (in `public/.htaccess`, copied into `/out`)
- Forces HTTPS
- Redirects `www.twachennai.org` → `twachennai.org`
- Serves clean URLs (`/about` → `/about/index.html`)
- Sets security + caching headers
- `ErrorDocument 404 → /404.html`

Journal routes added to `public/.htaccess`: `/blog/<slug>/`, `/blog/preview/` and
`/blog/sitemap.xml` are served by `api/page.php`; `/blog/__shell/` is blocked.
`public/api/.htaccess` routes `/api/v1/*` to `api/index.php` and passes the
`Authorization` header through; `public/api/lib/.htaccess` denies direct access.

The Journal runs on journal-kit (`packages/journal-kit/`). `npm run build` ends with
`scripts/journal-build.mjs` (the `postbuild` step), which adds three things to `/out`:
- `api/vendor/journal-kit/`: the kit's PHP core and contract, copied unchanged, with a deny-all `.htaccess`.
- `api/lib/journal/`: TWA's integration (`site.json` and the SQLite, media and credentials adapters).
- `api/schema/journal-post.schema.json`, `journal-openapi.json` and `journal-contract.json`, generated for agents.

If the server still has `api/lib/journal.php` from an earlier build, delete it. It is no longer
used, and the FTP deploy does not remove old files (`dangerous-clean-slate: false`).

## Journal + UPI backend (PHP, same host)

The Journal connector, article pages and UPI donation API are small dependency-free PHP
files deployed with the site (`/api/`). They keep data in one SQLite file, and keep all
credentials in a **private folder outside the web root that the FTP deploy never touches**.

### Requirements (check once in DirectAdmin → PHP settings)
- PHP **8.0 or newer** with `pdo_sqlite`, `mbstring`, `openssl`, `json` (all standard)
- `.htaccess` rewrites enabled (already used by the site)

### One-time setup (automatic on twachennai.org)
The live site creates `twa-private/` itself, next to `public_html`, the first time the API needs it
(`public/api/lib/first-run.php`). It uses the templates in `deploy/twa-private.example/` and generates
the preview secret on the server. It never changes a folder that already exists, so later edits in File
Manager are safe. To check it: `https://twachennai.org/api/v1/donations/config` shows the UPI ID. If
setup could not run, the answer is `not_configured` with a `setup` reason:

| `setup` | Meaning |
|---|---|
| `folder_exists` | `twa-private/` exists but this file is missing from it. Add it from the template. |
| `parent_not_writable` | PHP may not write next to `public_html`. Follow the manual steps below. |
| `parent_is_public` / `unexpected_web_root` | The folder would be reachable from the web, so nothing was written. Set `TWA_PRIVATE_DIR`. |
| `other_host` | Not twachennai.org (for example staging). Set it up by hand. |
| `templates_incomplete` | A deploy is still uploading. Try again in a few minutes. |

**First admin and staff token:** `claims.json` holds only digests, so it names nobody. Make new ones with
`node scripts/twa-secrets.mjs claim <email>` (one-time password, valid 14 days) and
`token staff accounts`. They are read only when the folder is created. Afterwards, edit the files on the server.

**By hand (staging, or if automatic setup reports a problem):**
1. Create the private folder **next to** the web root, e.g.
   `/home/<user>/domains/twachennai.org/twa-private/` (if `public_html` is
   `/home/<user>/domains/twachennai.org/public_html/`). Permissions: folder `700`, files `600`.
   If it must live elsewhere, set the `TWA_PRIVATE_DIR` environment variable for PHP.
2. Copy the three templates from `deploy/twa-private.example/` into it and edit:
   - `site.php`: `base_url` (`https://twachennai.org`, or the staging URL), `environment`.
   - `journal.php`: one token digest per agent, editor and publisher, plus `preview_secret`.
   - `donations.php`: UPI ID `PPQR01.REORGO@iob` (already filled in, keep exactly), the
     payee name, any `extra_params` from TWA's official IOB QR, and the staff token digest.
3. Generate secrets locally (never commit them):
   ```bash
   node scripts/twa-secrets.mjs token agent muse       # repeat for dots, claude
   node scripts/twa-secrets.mjs token editor twa-editor
   node scripts/twa-secrets.mjs token publisher twa
   node scripts/twa-secrets.mjs token staff accounts
   node scripts/twa-secrets.mjs secret                  # preview_secret
   ```
   Paste only the **digests** into the config files. Hand each plain token to its owner once,
   over a private channel.
4. Deploy (push to `main`), then smoke-test:
   ```bash
   curl -s https://twachennai.org/api/v1                       # JSON index
   curl -s https://twachennai.org/api/v1/donations/config      # payee.vpa = PPQR01.REORGO@iob
   curl -s -o /dev/null -w '%{http_code}\n' https://twachennai.org/api/lib/core.php   # 403/404
   curl -s https://twachennai.org/api/v1/capabilities -H "Authorization: Bearer <agent token>"
   curl -s https://twachennai.org/blog/sitemap.xml
   ```
   Until a section is configured, its endpoints return `503 not_configured`, and the Donate
   page falls back to bank transfer + pledge.

Try it on a **staging** copy first if possible (subdomain with its own `twa-private/`,
`environment: 'staging'`, separate tokens and no event sources).

### Blog Admin (staff accounts, journal-kit 1.1)
Staff sign in at `/journal-desk/` with email and password (roles admin, publisher, editor). Agents and
the BillBase portal keep using connector tokens. Staff guide: `docs/blog-admin.md`.

1. **Database:** no manual step. The first API request after deploying runs migration 2, which adds
   the tables `staff_users`, `staff_sessions`, `login_failures`, `actor_activity` and
   `media_uploads` to `twa-private/twa.sqlite`. Existing posts, revisions and donations are untouched.
   Back up `twa.sqlite` before the first deploy of this version.
2. **First admin (no SSH needed):** run `node scripts/twa-secrets.mjs admin <email> "<Full Name>"`
   locally, paste the printed entry into `journal.php` → `accounts` → `bootstrap_admins`, and give the
   one-time password to that person privately. Their first sign-in creates the account and makes them
   choose a password; then delete the entry. Everyone else is added in Blog Admin → Team.
   With SSH, `php api/lib/journal/accounts-cli.php add <email> "<Name>" admin` does the same
   (run with `TWA_PRIVATE_DIR` set if the folder is not next to the web root).
3. **Uploads folder:** the web root's `journal-media/uploads/` must be writable by PHP (created on
   the first upload; check with DirectAdmin File Manager if uploads report "not writable"). It writes
   its own `.htaccess` that serves only the images it saved. The FTP deploy excludes this folder, so
   uploads survive deploys; include it in backups.
4. **BillBase Blog Portal:** two site-scoped credentials (`portal:billbase` agent,
   `portal:billbase-publisher` publisher). Pairing steps: `docs/journal-connector/billbase-portal.md`.

### Backups
Back up `twa-private/twa.sqlite` with the site backups. It holds Journal revisions, the
audit log and donation records. The SQLite file uses WAL mode, so copy
`twa.sqlite`, `twa.sqlite-wal` and `twa.sqlite-shm` together, or copy them while the site is idle.

### Deploy and rollback
- **Deploy:** merge into `main` and push; GitHub Actions builds and uploads (1–5 minutes). Then run
  the smoke tests above and sign in to `/journal-desk/`.
- **Roll back the site:** revert the merge commit on `main` (`git revert -m 1 <merge>`) and push; the
  previous build is uploaded. Files that only the new build added stay on the server but are unused.
- **Roll back the database:** not normally needed. Migration 2 only adds tables, and older code
  ignores them. If you must, restore the `twa.sqlite` backup taken before the deploy (this loses
  posts, reviews and donation records made since).
- **Lost admin access:** add a `bootstrap_admins` entry for a new email (step 2 above), or run
  `accounts-cli.php reset <email>` over SSH.

### If PHP is down
`/api/health.php` loads no site code and answers `ok` whenever PHP runs on the host.
- **Health check fails** (for example LiteSpeed's "503 The server is temporarily busy"): the hosting
  account's PHP is at fault, and redeploying or rolling back the site will not help. In DirectAdmin,
  re-select the domain's PHP version and look at the error log and resource usage; otherwise ask the
  host to check `lsphp` for the account. The deploy's FTP login cannot restart PHP.
- **Health check says `ok` but `/api/v1` fails:** the problem is in the site's code or `twa-private/`.

Static pages keep working either way; Donate falls back to bank transfer and the pledge form.

### Docs
- Journal connector for agents: `docs/journal-connector/README.md` (API), `docs/journal-connector/agents.md` (drafting guide)
- BillBase Blog Portal pairing: `docs/journal-connector/billbase-portal.md`
- Blog Admin staff guide: `docs/blog-admin.md`
- UPI donations, verification and reconciliation: `docs/donations-upi.md`
- Blog Admin (staff sign-in, editing, review, publish): `/journal-desk/` (unlisted, `noindex`)

## Launch checklist (Journal + UPI)
- [ ] PHP ≥ 8.0 with `pdo_sqlite` confirmed on the host; `/api/v1` returns JSON over HTTPS.
- [ ] `/api/v1/donations/config` shows the UPI ID (first-run setup created `twa-private/`).
- [ ] Agent tokens issued; first Blog Admin account bootstrapped and its `bootstrap_admins` entry removed.
- [ ] Staff added in Blog Admin → Team with the right roles; publishers are named TWA staff only.
- [ ] An image uploaded in Blog Admin → Media loads at its `/journal-media/uploads/…` address, and
      `/journal-media/uploads/.htaccess` returns 403.
- [ ] `/api/lib/*.php` and `/api/vendor/journal-kit/` return 403/404; `Authorization` reaches PHP (capabilities returns 200 with a valid token).
- [ ] `/api/schema/journal-post.schema.json` names `twa-chennai` and `/api/vendor/journal-kit/VERSION` is not reachable (403).
- [ ] Demo drafts created, previewed and reviewed on staging; **not published** on production.
- [ ] A published article on staging actually renders (not stuck on "Loading article…"). This proves the
      FTP upload kept the `_next/static/chunks/app/blog/[slug]/` folder, whose name contains brackets.
- [ ] Payee name in `donations.php` matches TWA's official IOB QR for `PPQR01.REORGO@iob`;
      any merchant fields from that QR copied into `extra_params`.
- [ ] **Real devices:** on Android (two UPI apps) and iPhone (two UPI apps), scan the QR and tap
      "Pay ₹X with a UPI app". Each must show `PPQR01.REORGO@iob`, the payee name and the selected amount prefilled.
- [ ] One small live payment made and reconciled via `/api/v1/payments/reconcile`; receipt number issued.
- [ ] Staff know the reconciliation routine (`docs/donations-upi.md`) and the 80G receipt process.
- [ ] Google Search Console: submit `https://twachennai.org/blog/sitemap.xml`.

## Restoring the backend later
If you move to a Node-capable host and want the admin CMS + database + server-side
payments back, follow `_disabled/README.md`.

---

**After adding GitHub secrets, push any commit to `main`. GitHub Actions will build
and FTP-upload automatically. Watch the Actions tab on GitHub to see it run. First
deploy takes 3–5 minutes. After that, 1–2 minutes per push.**
