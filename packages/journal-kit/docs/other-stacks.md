# Using journal-kit from a different stack

The core comes in two parts:

- The **contract**: the JSON Schema, OpenAPI and `contract.json`. It is plain data and works with any stack.
- The **reference implementation**: the PHP core and the React components.

A site on another stack (Django, Rails, Laravel, Express, .NET, a headless CMS…) reuses the contract unchanged. It adds a thin adapter in its own language. Either way the site keeps its `site.json`, and the same conformance suite proves the result.

## Choose a route

| | A. Keep the PHP core, adapt the edges | B. Implement the contract natively |
|---|---|---|
| Use when | The host can run PHP 8 next to your app (most shared hosts, containers, a sidecar) | PHP is not an option, or drafts must land directly in an existing CMS |
| You write | Three small adapter classes (Store, Media, Credentials) and routing | The endpoints in `openapi.json` and the rules below, in your language |
| You reuse | Everything: validation, workflow, previews, pages, sitemap | The bound JSON Schema, `openapi.json`, `contract.json`, the conformance suite and, if your front end is React, the components |
| Effort | Small | Moderate. The schema covers payload shape; you implement the workflow rules |

**Route A** is the thin-adapter path with no rule re-implementation. The adapter interfaces and the two worked examples are described in the main README. Typical stores are a set of SQL tables or a single locked JSON file. To route to the core, send `{api}/…` and the journal page URLs (`{journal}/{slug}/`, `{journal}/preview/`, `{journal}/sitemap.xml`) to two small PHP front controllers. Your main app keeps every other URL. The `Store` adapter can write to your app's own database tables.

**Route B** is described in the rest of this page.

## Route B: native implementation

### 1. Generate your site's contract files

```sh
node packages/journal-kit/tools/bind-schema.mjs site.json > journal-post.schema.json
# or all three files at once, for publishing to agents:
node -e "import('journal-kit/tools/kit.mjs').then(k => k.writePublicContract('public/journal', k.loadSite('site.json')))"
```

The bound schema fixes `site_id`, the topic ids, the languages and the site's media folders. Publish it (and `journal-openapi.json`) where agents can read it, and point `paths.schema` at it.

### 2. Validate drafts with the schema

Any JSON Schema draft 2020-12 validator works:

| Language | Validator |
|---|---|
| JavaScript | Ajv (`ajv/dist/2020`) with `ajv-formats` |
| Python | `jsonschema` (`Draft202012Validator`) |
| Ruby | `json_schemer` |
| PHP | `opis/json-schema` |
| .NET | `JsonSchema.Net` |
| Go | `santhosh-tekuri/jsonschema` |

Check `site_id` **before** schema validation: a draft for another site must get `403 site_mismatch`, not 422. Map schema errors to the contract's envelope, with JSON-path style paths such as `$.blocks[2].text`:

```json
{ "ok": false, "error": { "code": "validation_failed", "message": "…", "fields": [{ "path": "$.blocks[2].text", "message": "…" }] } }
```

### 3. Implement the rules the schema cannot express

These come from `contract.json → workflow.rules`, `roles`, `review_policies`, `layouts`, `media` and `errors`. The PHP core is the reference: `php/src/Workflow.php`, `Policy.php`, `Validation/ArticleValidator.php`, `PreviewTokens.php` and `Reader.php`.

- **Auth:**
  - Bearer token (and the site's `token_header`, if set), resolved to an actor and a role.
  - Permissions per role are in `contract.json → roles`.
  - Missing or unknown token → `401 unauthorized`. Missing permission → `403 forbidden` with `required_permission`.
  - Refuse authenticated calls over plain HTTP in production (`403 https_required`).
- **Create** (`POST /posts`):
  - Re-sending identical content for an existing `external_post_id` returns `200` with `idempotent_replay: true`. Different content → `409 post_exists`.
  - The slug must be free across posts, published slugs and redirects → `409 slug_taken`.
- **Update** (`PUT /posts/{id}`):
  - `base_revision` is required (`422`) and must equal the latest revision → `409 stale_revision` with `current_revision`.
  - Resending the same update is an idempotent replay.
  - Revisions are immutable and numbered from 1.
- **Media:**
  - Remote images must be on an approved https host (`422`).
  - At publish time, site-relative images must exist → `422 media_missing` with `missing: [paths]`.
- **Image library** (optional; `media.upload` in the capabilities, otherwise `/media` answers `404`):
  - Judge a file by its bytes: JPEG, PNG, WebP or GIF only, within `limits.max_image_bytes` and `limits.image_pixels`. Choose the stored name yourself.
  - The same bytes sent twice are one item (`200`, `duplicate: true`).
  - An image that a post's latest or live revision uses cannot be deleted → `409 media_in_use` with `posts`.
  - Serve the folder without executing anything in it.
- **Featured:** only callers with `posts.feature` may set `featured`. For anyone else, drop it and add a warning at `$.featured`.
- **Provenance:**
  - A revision is agent-written when an agent credential sent it, or when `submitted_by.agent` is set.
  - A post that was ever agent-written stays `agent_involved`.
- **Sensitivity:** `health_content`, or a layout with `always_sensitive`, or any topic the site marks `sensitive`.
- **Review gate:**
  - Under `all_agent` (the default), an agent-written revision needs an `approved` review of that exact revision before publishing.
  - Under `agent_health`, this applies only when the revision is also sensitive.
  - Otherwise publishing returns `409 review_required`.
- **Publish:**
  - Only the latest revision can be published (`409 stale_revision`). Publishing the same revision again returns `unchanged: true`.
  - A changed slug leaves a `301` redirect from the old one.
  - Readers keep seeing the published revision while newer drafts exist.
- **Unpublish:** `410 gone` for the public article, removed from lists and the sitemap. Repeating it returns `unchanged: true`.
- **Previews:**
  - Signed, expiring tokens bound to the site, the post and one revision. TTL within `contract.json → limits.preview_ttl_seconds`.
  - Invalid or expired → `403 preview_invalid`.
  - Never cached (`Cache-Control: no-store`) or indexed (`X-Robots-Tag: noindex`).
- **Limits:** request bodies over `limits.max_body_bytes` → `413 payload_too_large`. Non-JSON → `415` or `400 invalid_json`.

Use exactly the error codes and statuses in `contract.json → errors`; clients branch on `error.code`.

### 4. Serve the public read API

`GET /public/posts`, `/public/posts/{slug}` and `/public/preview?token=` return the `PublicPost` shape in `openapi.json`, which is what the front end renders. Never include editor notes or unpublished revisions.

### 5. Render

- **React front end (any framework):** use `journal-kit/react/landing`, `/article` and `/desk` with your `site.json`, plus `journal-kit/styles.css` and your `--jr-*` token values. Without server-injected data, the article component fetches `{api}/public/posts/{slug}` (or `/public/preview`) itself, so a static page per route is enough. Server-rendered metadata (title, canonical, Open Graph) then becomes your server's job; see `php/src/Pages.php` for the tags to emit.
- **Other front ends:** render from `PublicPost` JSON. `contract.json → blocks` lists each block's fields and keyboard behaviour. `styles.css` can be reused as-is if you emit the same `jr-*` markup (see `src/Blocks.tsx`).

### 6. Prove it with the conformance suite

```js
import { registerConformance } from 'journal-kit/conformance'
registerConformance({ site, server: () => ({ base, tokens }), examples, approvedHost, pages: false })
```

Use `pages: true` once your server also renders `{journal}/{slug}/`, the preview page and the sitemap. The suite needs a throwaway store, mock tokens for two agents, an editor and a publisher, and the default `all_agent` policy.

## Keeping in step with kit releases

Pin the contract version you implement (`kit` in `site.json`, `schema_versions` you accept, `api_version`), and read `CHANGELOG.md` before upgrading. Minor releases only add things. A new block type, for example, means a new `schema_version` that you can start accepting when ready. Major releases list what to change. Re-run the conformance suite from the new release before switching.
