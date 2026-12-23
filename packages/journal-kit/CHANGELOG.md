# Changelog

All notable changes to journal-kit. Versioning rules: README.md → Versioning.

## 1.1.0 (unreleased)

Blog Admin features, all additive and optional: sites without the new adapters behave exactly as on 1.0.0 (schema_version stays 1.0, api_version v1).

- Staff accounts (`contract.json → accounts`): email + password sign-in (`POST /session`), expiring session tokens stored as digests, one-time passwords for new accounts and resets that only allow choosing a new password (`403 password_change_required`), sign-in throttling (`429 rate_limited`), admin-only team management (`/users`). New `admin` role = publisher + `users.manage`. Needs a Store that also implements the new optional `JournalKit\StaffStore`.
- Activity log (`GET /audit`, `audit.read`) and connection status (`GET /connections`, `connections.read`): who changed what, and when each connector credential (agent, portal) was last seen. Connection listing needs the optional `JournalKit\CredentialDirectory` on the Credentials adapter.
- Media uploads (`GET|POST /media`, `media.read` / `media.upload`, `contract.json → uploads`): type checked from the bytes; EXIF/GPS/XMP/comments stripped without re-encoding (JPEG orientation kept). Needs the optional `JournalKit\MediaLibrary` on the Media adapter.
- Status views name the actor of each revision and review (`actor_name`, `created_by_name`); capabilities report `accounts`, `uploads` and the caller's `name` and `via`.
- Errors added: `invalid_credentials` 401, `password_change_required` 403, `user_exists` 409, `rate_limited` 429.
- Desk (`journal-kit/react/desk`): full Blog Admin — sign-in, article editor with every block type, media library, revision history with restore, team, connections and activity.
- Reference client (`clients/php/JournalClient.php`, `JournalKit\Client\JournalClient`): for a central console or agent runner — checks the site ID, reports connection status (`connected`, `credential_rejected`, `unreachable`, `site_not_configured`), retries only retry-safe calls (idempotent create, publish/unpublish) on network errors, 429 and 5xx.
- `stale_revision` errors now also name who saved the newer revision (`current_revision_by_name`) and when (`current_revision_at`).
- Bootstrap admins accept bcrypt hashes with `$2a# Changelog

All notable changes to journal-kit. Versioning rules: README.md → Versioning.

## 1.1.0 (unreleased)

Blog Admin features, all additive and optional: sites without the new adapters behave exactly as on 1.0.0 (schema_version stays 1.0, api_version v1).

- Staff accounts (`contract.json → accounts`): email + password sign-in (`POST /session`), expiring session tokens stored as digests, one-time passwords for new accounts and resets that only allow choosing a new password (`403 password_change_required`), sign-in throttling (`429 rate_limited`), admin-only team management (`/users`). New `admin` role = publisher + `users.manage`. Needs a Store that also implements the new optional `JournalKit\StaffStore`.
- Activity log (`GET /audit`, `audit.read`) and connection status (`GET /connections`, `connections.read`): who changed what, and when each connector credential (agent, portal) was last seen. Connection listing needs the optional `JournalKit\CredentialDirectory` on the Credentials adapter.
- Media uploads (`GET|POST /media`, `media.read` / `media.upload`, `contract.json → uploads`): type checked from the bytes; EXIF/GPS/XMP/comments stripped without re-encoding (JPEG orientation kept). Needs the optional `JournalKit\MediaLibrary` on the Media adapter.
- Status views name the actor of each revision and review (`actor_name`, `created_by_name`); capabilities report `accounts`, `uploads` and the caller's `name` and `via`.
- Errors added: `invalid_credentials` 401, `password_change_required` 403, `user_exists` 409, `rate_limited` 429.
, `$2b# Changelog

All notable changes to journal-kit. Versioning rules: README.md → Versioning.

## 1.1.0 (unreleased)

Blog Admin features, all additive and optional: sites without the new adapters behave exactly as on 1.0.0 (schema_version stays 1.0, api_version v1).

- Staff accounts (`contract.json → accounts`): email + password sign-in (`POST /session`), expiring session tokens stored as digests, one-time passwords for new accounts and resets that only allow choosing a new password (`403 password_change_required`), sign-in throttling (`429 rate_limited`), admin-only team management (`/users`). New `admin` role = publisher + `users.manage`. Needs a Store that also implements the new optional `JournalKit\StaffStore`.
- Activity log (`GET /audit`, `audit.read`) and connection status (`GET /connections`, `connections.read`): who changed what, and when each connector credential (agent, portal) was last seen. Connection listing needs the optional `JournalKit\CredentialDirectory` on the Credentials adapter.
- Media uploads (`GET|POST /media`, `media.read` / `media.upload`, `contract.json → uploads`): type checked from the bytes; EXIF/GPS/XMP/comments stripped without re-encoding (JPEG orientation kept). Needs the optional `JournalKit\MediaLibrary` on the Media adapter.
- Status views name the actor of each revision and review (`actor_name`, `created_by_name`); capabilities report `accounts`, `uploads` and the caller's `name` and `via`.
- Errors added: `invalid_credentials` 401, `password_change_required` 403, `user_exists` 409, `rate_limited` 429.
 or `$2y# Changelog

All notable changes to journal-kit. Versioning rules: README.md → Versioning.

## 1.1.0 (unreleased)

Blog Admin features, all additive and optional: sites without the new adapters behave exactly as on 1.0.0 (schema_version stays 1.0, api_version v1).

- Staff accounts (`contract.json → accounts`): email + password sign-in (`POST /session`), expiring session tokens stored as digests, one-time passwords for new accounts and resets that only allow choosing a new password (`403 password_change_required`), sign-in throttling (`429 rate_limited`), admin-only team management (`/users`). New `admin` role = publisher + `users.manage`. Needs a Store that also implements the new optional `JournalKit\StaffStore`.
- Activity log (`GET /audit`, `audit.read`) and connection status (`GET /connections`, `connections.read`): who changed what, and when each connector credential (agent, portal) was last seen. Connection listing needs the optional `JournalKit\CredentialDirectory` on the Credentials adapter.
- Media uploads (`GET|POST /media`, `media.read` / `media.upload`, `contract.json → uploads`): type checked from the bytes; EXIF/GPS/XMP/comments stripped without re-encoding (JPEG orientation kept). Needs the optional `JournalKit\MediaLibrary` on the Media adapter.
- Status views name the actor of each revision and review (`actor_name`, `created_by_name`); capabilities report `accounts`, `uploads` and the caller's `name` and `via`.
- Errors added: `invalid_credentials` 401, `password_change_required` 403, `user_exists` 409, `rate_limited` 429.
 prefixes (as produced by Node's bcryptjs).
- Fixes during 1.1 development: failed sign-ins are now counted (they were rolled back with the error), unknown emails take as long as wrong passwords, and JPEG orientation is written straight after SOI when metadata is stripped.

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
