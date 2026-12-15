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
npm run dev                  # http://localhost:3000
npm run build                # produces ./out
npm run serve                # preview the static ./out locally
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

### One-time setup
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

### Backups
Back up `twa-private/twa.sqlite` with the site backups. It holds Journal revisions, the
audit log and donation records. The SQLite file uses WAL mode, so copy
`twa.sqlite`, `twa.sqlite-wal` and `twa.sqlite-shm` together, or copy them while the site is idle.

### Docs
- Journal connector for agents: `docs/journal-connector/README.md`
- UPI donations, verification and reconciliation: `docs/donations-upi.md`
- Editors' review/publish page: `/journal-desk/` (unlisted, `noindex`)

## Launch checklist (Journal + UPI)
- [ ] PHP ≥ 8.0 with `pdo_sqlite` confirmed on the host; `/api/v1` returns JSON over HTTPS.
- [ ] `twa-private/` created outside the web root with `site.php`, `journal.php`, `donations.php`.
- [ ] Agent, editor and publisher tokens issued; publisher token held by TWA staff only.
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
