# TWA Journal: journal-kit integration for TWA Chennai

The TWA Journal (`/blog`) is the first site built on [journal-kit](../../packages/journal-kit/README.md). Everything TWA-specific is in this folder. The kit itself is used exactly as shipped.

| File | What it holds |
|---|---|
| `site.json` | Branding (TWA Chennai, "TWA Journal"), the 11 categories (awareness, treatment, screening, nutrition and research are sensitive), paths (`/blog`, `/journal-desk`, `/api/v1`), languages (en, ta), media folders, SEO, the copy, the Donate call to action and the links at the end of each article. Public: it ships to browsers and to `out/api/lib/journal/`. |
| `site.ts` | `site.json` typed for the React components (`twaJournalSite`). |
| `theme.css` | Maps TWA's design variables (`app/globals.css`) onto the kit's `--jr-*` tokens. |
| `php/bootstrap.php` | `twa_journal_kit()`: builds the kit from `site.json`, TWA's runtime settings (`twa-private/site.php`) and the adapters below. |
| `php/TwaSqliteStore.php` | Database adapter on TWA's SQLite file (`posts`, `revisions`, `reviews`, `slug_redirects`, `audit_log`). |
| `php/TwaMedia.php` | Media adapter: images under the site's folders, or on approved https hosts. Uploads (journal-kit 1.1) are kept in `/journal-media/` and listed in the `journal_media` table. |
| `php/TwaCredentials.php` | Credentials adapter. Reads **only** `twa-private/journal.php` (token digests and the preview secret), never the donation settings. |

How it is wired:

- **Pages:** `app/blog/page.tsx`, `app/blog/[slug]/page.tsx` (the article shell) and `app/journal-desk/page.tsx` render the kit's components with `twaJournalSite`. Their layouts import `journal-kit/styles.css` and `theme.css`.
- **API and article pages:** `public/api/index.php` hands `/api/v1/{capabilities,posts,public}` to the kit. `public/api/page.php` hands `/blog/<slug>/`, `/blog/preview/` and `/blog/sitemap.xml` to it.
- **Build:** `scripts/journal-build.mjs` (run as `postbuild`) does three things:
  - Copies the kit to `out/api/vendor/journal-kit/`.
  - Copies this folder's `site.json` and `php/` files to `out/api/lib/journal/`.
  - Writes the TWA-bound schema, OpenAPI and contract to `out/api/schema/`.

Donations (`public/api/lib/donations.php`, `app/components/Upi*.tsx`) are separate and do not use the kit. Journal credentials cannot reach them.

To change categories, wording or branding, edit `site.json` (and `theme.css` for colours), rebuild, and run `npm run test:schema` and `npm run test:api`. Agents get the updated schema from `/api/schema/journal-post.schema.json` after the deploy. Removing a category that published articles use makes their next revision fail validation. Retag those articles first.
