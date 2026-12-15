# Sample site: "Workshop Notes" (portability check)

A second, fictional site on the **unchanged** journal-kit core. It shows, and `tests/portability.test.mjs` verifies, that the module is not tied to TWA. Kestrel Valley Makerspace is invented: the domain is `makers.example.org`, and all content is labelled `[SAMPLE]`.

What differs from TWA, all of it outside the core:

| | TWA Journal | Workshop Notes (sample) |
|---|---|---|
| Journal, desk, API paths | `/blog`, `/journal-desk`, `/api/v1` | `/notes`, `/notes-desk`, `/connector/v1` |
| Categories | 11 health and community topics; 5 sensitive | 6 workshop topics; `safety` sensitive |
| Languages, locale | en, ta; en-IN, Asia/Kolkata | en, cy; en-GB, Europe/London |
| Layout labels | Community story, Awareness guide, Event journal | Member story, How-to guide, Event write-up |
| Branding | TWA green, Playfair/Inter, rounded | Rust and charcoal, slab serif, square corners |
| Storage | SQLite tables (`TwaSqliteStore`) | One JSON file with file locking (`JsonFileStore`) |
| Credentials | `twa-private/journal.php`, `X-TWA-Token` header | `journal.json` outside the web root, `X-Makers-Token` header |

Files:

- `site.json`: the configuration.
- `content/`: three sample drafts.
- `server/`: the three adapters, the bootstrap and the front controllers, plus `router.php` for PHP's built-in server.
- `web/`: a minimal Next.js app.
- `build.mjs`: builds it all into `web/out`.

```sh
npm run build:sample                                   # next build + placeholder images + kit install
PHP_BIN=/path/to/php npm run test:portability          # also needs the TWA build (npm run build)
```

The test does four things:

- Checks that both sites deploy byte-identical kit files, and that the kit names neither site.
- Checks that each site's bound schema rejects the other's drafts.
- Runs the shared conformance suite against this site's connector.
- Opens the pages in a real browser to confirm the sample's branding and categories (screenshots in `test-results/portability/`).

To browse it locally, create a private folder with a `journal.json`. Use the shape documented in `server/bootstrap.php` and mock tokens only. Then run:

```sh
SAMPLE_PRIVATE_DIR=/path/to/private php -S 127.0.0.1:8098 -t examples/sample-site/web/out examples/sample-site/server/router.php
```
