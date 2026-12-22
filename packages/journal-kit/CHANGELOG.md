# Changelog

All notable changes to journal-kit. Versioning rules: README.md → Versioning.

## 1.1.0

An optional image library, so that editors can upload images over the connector. Sites that do not add it keep working unchanged.

- `GET /media`, `POST /media` (multipart), `PUT /media/{media_id}` and `DELETE /media/{media_id}`, with `media.upload` in `GET /capabilities` when the site has a library. Without one, they answer `404 not_found`.
- PHP: `MediaLibrary`, an optional interface that extends `Media`. The core checks the file (JPEG, PNG, WebP or GIF by its bytes, `limits.max_image_bytes`, `limits.image_pixels`), stores the same image once, and refuses to delete one that a post's latest or live revision uses.
- Permissions `media.read` (all roles), `media.write` and `media.delete` (editor, publisher). Error code `media_in_use` (409).
- `Http\Request` reads multipart fields and files.
- Conformance cases for sites with and without a library.
- `site.json` → `review.sensitive` says what sensitive content means on a site (health, tax, …), and `GET /capabilities` → `sensitive` passes it to editing tools.
- `site.json` → `paths.trailing_slash: false` for sites whose addresses end without a slash.

## 1.0.0 (unreleased)

First release: the journal module extracted from its first production site so that other sites can reuse it.

- Contract (`contract/`):
  - `contract.json`: layouts, palettes, hero styles, 14 block definitions (4 interactive, with keyboard behaviour), roles, review policies, workflow rules, limits and error codes.
  - `article.schema.json`: schema_version 1.0.
  - `site.schema.json`: site configuration.
  - `openapi.json`: connector API v1.
  - Neutral examples.
- PHP core (`JournalKit\`):
  - Validation, workflow (idempotent drafts, stale-write rejection, review gate, publish/unpublish, redirects), signed previews, public reader, server-rendered article pages and sitemap.
  - Adapter interfaces `Store`, `Media` and `Credentials`.
- React core:
  - `JournalLanding`, `JournalArticle`, `JournalDesk` and `Blocks`, configured by `site.json`.
  - `styles.css` themed by `--jr-*` tokens.
- Tools: `bindSchema`, `bindOpenApi`, `checkSite`, `installPhp`, `writePublicContract`, and the `install.mjs` and `bind-schema.mjs` CLIs.
- Conformance suite (`conformance/suite.mjs`) and the core's consistency tests (`test/contract.test.mjs`).
