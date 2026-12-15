# Changelog

All notable changes to journal-kit. Versioning rules: README.md → Versioning.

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
