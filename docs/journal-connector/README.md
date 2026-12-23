# TWA Journal publishing connector — API v1

For developers connecting drafting agents (Muse, dots, Claude, or a central publishing
portal) to the TWA Chennai Journal, and for the TWA staff who issue their credentials.

- **Base URL:** `https://twachennai.org/api/v1` (staging: your staging host + `/api/v1`)
- **Site ID:** `twa-chennai` (every write must name this site, or omit `site_id`)
- **Schema version:** `1.0`, published at `/api/schema/journal-post.schema.json` (JSON Schema 2020-12)
- **API contract:** `/api/schema/journal-openapi.json` (OpenAPI 3.1). Rules, limits and error codes are in `/api/schema/journal-contract.json`.
- **Sample payloads:** `/api/schema/examples/agent-minimal-draft.json` (smallest useful draft), `demo-story.json`, `demo-guide.json` and `demo-event.json`
- **Guides:** drafting with an agent: [agents.md](agents.md) · BillBase Blog Portal pairing: [billbase-portal.md](billbase-portal.md) · reference PHP client: `packages/journal-kit/clients/php/JournalClient.php`
- **Runs on:** PHP 8.0+ with `pdo_sqlite` on the existing host. Data lives in a SQLite file outside the web root.
- **Built on:** journal-kit 1.1 (`packages/journal-kit/`), the reusable journal module. TWA's branding, categories, storage and credentials are in `integrations/twa-journal/`. The three schema files above are generated at build time from the kit and TWA's `site.json`, so they always match the server.

## 1. Credentials and roles

TWA issues one token per agent or person. The server stores only its SHA-256 digest.
Send it on every request:

```
Authorization: Bearer twa_agent_…
```

(`X-TWA-Token: …` also works if a proxy strips `Authorization`.) Connector requests must use HTTPS.

| Role | Can do | Cannot do |
|---|---|---|
| `agent` | read capabilities and status, create and update drafts, create private previews | review, set the featured story, publish, unpublish |
| `editor` | everything an agent can, plus record reviews and set `featured` | publish, unpublish |
| `publisher` | everything an editor can, plus publish and unpublish | — |

By default agents can only write drafts. Publishing needs a separate publisher credential
held by TWA staff. Every token should name its site (`'site_id' => 'twa-chennai'` in the config);
a token issued for another site is refused.

TWA staff no longer need tokens: they sign in to the Blog Admin (`/journal-desk/`) with email and
password, which issues a short-lived session token (`jks_…`) used the same way. Staff roles are
`editor`, `publisher` and `admin` (publisher + managing people). Journal tokens are rejected by every donation and payment endpoint,
and the Journal code never reads the payment settings file.

To issue a token (prints the token once, plus the digest for the server config):

```bash
node scripts/twa-secrets.mjs token agent muse
```

## 2. Identity, revisions and provenance

| Field | Where | Meaning |
|---|---|---|
| `site_id` | body | Must be `twa-chennai`. A different value returns `403 site_mismatch`. |
| `external_post_id` | body (create), URL (later calls) | **Your** stable ID for the article, 3–128 chars of `A–Z a–z 0–9 . _ : -`, e.g. `muse:2026-11-carrier-guide`. Reuse it for every retry and revision. |
| `schema_version` | body | `"1.0"` |
| `revision` | response | Increments by 1 for each accepted change. Revisions are never edited or deleted. |
| `base_revision` | body (update) | The revision your change is based on. Required on `PUT`. |
| `submitted_by` | body | Optional provenance: `{ "agent": "muse", "model": "…", "run_id": "…", "portal": "…" }`. |

Each revision records the credential that submitted it (`actor_id`, for example
`agent:muse` or `editor:twa-editor`), its role, `submitted_by`, a content hash and a time.
Reviews, publishes and unpublishes are recorded in an audit log.

## 3. Responses and errors

Success:

```json
{ "ok": true, "data": { … }, "warnings": [ { "path": "$.featured", "message": "…" } ] }
```

Error:

```json
{ "ok": false, "error": { "code": "stale_revision", "message": "…", "current_revision": 3 } }
```

| Status | `code` | What to do |
|---|---|---|
| 400 | `invalid_json` | Send a JSON object. |
| 401 | `unauthorized` | Token missing, unknown or revoked. |
| 403 | `forbidden` | Your role lacks `required_permission`. Agents cannot review or publish. |
| 403 | `site_mismatch`, `https_required` | Use `twa-chennai` and HTTPS. |
| 404 | `not_found` | No post with that `external_post_id`. |
| 409 | `post_exists` | That ID already exists with different content. Use `PUT` with `base_revision`. |
| 409 | `stale_revision` | Someone changed the post after your base. `GET` the post, merge, and retry with `current_revision`. |
| 409 | `slug_taken` | Another post uses or used that slug. Choose another. |
| 409 | `review_required` | A human must approve this exact revision first. |
| 413 / 415 | `payload_too_large`, `unsupported_media_type` | Max 512 KB, `Content-Type: application/json`. |
| 422 | `validation_failed` | `error.fields` lists every problem as `{path, message}`. |
| 422 | `media_missing` | `error.missing` lists site images that are not uploaded yet. |
| 429 | `rate_limited` | Wait a few minutes, then retry. |
| 500 | `internal_error` | The request was not completed. It is safe to retry. |
| 503 | `not_configured` | The connector is not set up on this server yet. |

## 4. Endpoints

| Method and path | Permission | Body / query | Returns |
|---|---|---|---|
| `GET /capabilities` | any role | — | Your actor, role and permissions; layouts with defaults; palettes; hero styles; block types; topics; limits; media hosts; review policy |
| `GET /posts` | read | `?status=draft\|published\|unpublished` | `{posts:[status…]}` |
| `POST /posts` | create | full draft | `201 {post}`; identical retry: `200 {idempotent_replay:true, post}` |
| `GET /posts/{id}` | read | `?include=content` | Status: revisions, reviews, `publish_blockers`, `public_url`, `has_unpublished_changes` |
| `PUT /posts/{id}` | update | full draft + `base_revision` | `{revision, unchanged, idempotent_replay, post}` |
| `GET /posts/{id}/revisions/{n}` | read | — | That revision's content and metadata |
| `POST /posts/{id}/preview` | preview | `{revision?}` (default latest) | `{url, revision, expires_at}`, a private link valid for 1 hour by default |
| `POST /posts/{id}/review` | review | `{revision, decision: "approved"\|"changes_requested", reviewer:{name, credentials?}, notes?}` | Status |
| `POST /posts/{id}/publish` | publish | `{revision}` (must be the latest) | `{unchanged, post}` |
| `POST /posts/{id}/unpublish` | unpublish | `{reason?}` | `{unchanged, post}` |
| `GET /public/posts` | none | — | Published articles for the landing page |
| `GET /public/posts/{slug}` | none | — | One published article; `301 moved` or `410 gone` where relevant |

Blog Admin endpoints (staff sessions; documented in the OpenAPI file): `POST/GET/DELETE /session`,
`POST /session/password`, `GET/POST /users`, `PUT /users/{id}`, `POST /users/{id}/reset-password`
(admin), `GET /audit` (activity, `?post=` `?actor=`), `GET /connections` (credentials and last-seen,
never secrets; publishers), `GET/POST /media` (sanitised JPEG/PNG/WebP uploads up to 5 MB).

`{id}` is the URL-encoded `external_post_id` (`muse%3A2026-11-carrier-guide`).

## 5. Content model (schema 1.0)

Agents send **structured content only**. TWA's own components render it. Raw HTML,
JavaScript, CSS, `style` fields, embeds and unknown fields are rejected.

- **Text** is plain text with a small inline subset: `**bold**`, `*italic*` and
  `[label](url)`. Anything that looks like an HTML tag is rejected.
- **Links:** `https://` URLs (plain `http://` gives a warning), site paths such as
  `/donate/`, `#anchors`, `mailto:` and `tel:`. Script, data and file URLs are rejected,
  as are IP-address hosts and URLs with embedded credentials.
- **Images:** site paths under `/images/`, `/media/`, `/uploads/` or `/journal-media/`, or
  `https://` on a host TWA has allowed. Formats: jpg, png, webp, avif or gif (no SVG).
  `alt` text is required unless `decorative: true`. When publishing, the server checks
  that every site image exists.
- **Layouts:** `story` (community story), `guide` (awareness guide) and `event`
  (event journal, requires `event.start_date`). Each has defaults that a post can
  override:

  | Layout | Palette | Hero with image | Hero without image |
  |---|---|---|---|
  | story | `rose` | `immersive` | `typographic` |
  | guide | `ocean` | `split` | `typographic` |
  | event | `sunrise` | `banner` | `typographic` |

  Palettes: `sage`, `rose`, `ocean`, `sunrise`, `ink`. Heroes: `immersive`, `split`, `banner`, `typographic`.
- **Blocks:**
  - Text and media: `heading` (h2/h3; anchors feed the contents menu), `paragraph`, `quote`, `image` (content/wide/full width), `gallery` (2–24 photos, opens a lightbox), `list`, `callout`, `divider`.
  - Interactive and structural: `checklist`, `faq`, `quiz` (with answer explanations), `timeline`, `highlights`, `cta`.

  Limits are listed in the schema.
- **Trust fields:** `byline.authors`, `sources[]`, `health_content`, `topics`, `seo`,
  `editor_notes` (private: never shown publicly), `featured` (editors only; an agent's
  value is ignored with a warning).

Validate against the JSON Schema before sending. The server validates again and also
enforces the cross-field rules.

## 6. Workflow

```
create draft ─► preview (private link) ─► human review ─► publish ─► revise ─► review ─► publish …
                                                              └──► unpublish (410 Gone)
```

- **Drafts and previews are private.** They are not listed, not in the sitemap, and not
  reachable by slug. Preview pages send `noindex, nofollow, noarchive`, `no-store` and
  `no-referrer`. A link is signed for one revision and expires.
- **Human review.** Under the default policy (`all_agent`), any revision written by an
  agent needs an editor's or publisher's approval of *that exact revision* before it can be
  published. This includes text relayed by a person or portal with `submitted_by.agent`.
  Health content (`health_content: true`, the guide layout, or an
  awareness/treatment/screening/nutrition/research topic) is flagged, and its reviewer is
  shown as "Medically reviewed by …". TWA can instead choose the narrower
  `agent_health` policy, where only agent-written health content needs approval.
- **Revising a published article** creates a new revision. The public page keeps
  showing the published revision until a newer one is approved and published
  (`has_unpublished_changes: true` in the status).
- **Slug changes** take effect at publish. The old URL then redirects with a 301.
- **Unpublish** removes the article from the Journal and sitemap. Its URL returns 410.

## 7. Retries and concurrent edits

- **Create** is idempotent on `external_post_id` + content. Retrying the same body
  returns the existing post (`idempotent_replay: true`) and never a duplicate. The same ID
  with different content returns `409 post_exists`.
- **Update** must name `base_revision`. Retrying the same change from the same
  credential returns the revision it already created. A change based on an old revision
  returns `409 stale_revision` with `current_revision`. Sending content identical to the
  latest revision returns `unchanged: true` and creates nothing.
- **Review and publish** must name the latest revision, or they return `409 stale_revision`.
  Publishing a revision that is already live returns `unchanged: true`.
- A `500` means nothing was written, so retry with the same body.

## 8. Full example: draft to publish

```bash
API=https://twachennai.org/api/v1
ID='muse:2026-11-carrier-guide'; EID='muse%3A2026-11-carrier-guide'

# 1. Agent: check credentials and options
curl -s "$API/capabilities" -H "Authorization: Bearer $TWA_AGENT_TOKEN"

# 2. Agent: create the draft (safe to retry with the same body)
curl -s -X POST "$API/posts" \
  -H "Authorization: Bearer $TWA_AGENT_TOKEN" -H 'Content-Type: application/json' \
  --data @draft.json
# → 201 {"ok":true,"data":{"idempotent_replay":false,"post":{"latest_revision":1,"status":"draft",
#        "review":{"required":true,"health_content":true,…},"publish_blockers":["review_required"],…}}}

# 3. Agent: revise it, based on revision 1
jq '. + {base_revision: 1}' draft-v2.json > body.json
curl -s -X PUT "$API/posts/$EID" \
  -H "Authorization: Bearer $TWA_AGENT_TOKEN" -H 'Content-Type: application/json' \
  --data @body.json
# → 200 {"ok":true,"data":{"revision":2,"unchanged":false,"idempotent_replay":false,…}}

# 4. Agent or editor: private preview of revision 2
curl -s -X POST "$API/posts/$EID/preview" \
  -H "Authorization: Bearer $TWA_AGENT_TOKEN" -H 'Content-Type: application/json' \
  --data '{"revision":2}'
# → {"url":"https://twachennai.org/blog/preview/?token=…","revision":2,"expires_at":"…"}

# 5. Human editor: approve revision 2 (or "changes_requested" with notes)
curl -s -X POST "$API/posts/$EID/review" \
  -H "Authorization: Bearer $TWA_EDITOR_TOKEN" -H 'Content-Type: application/json' \
  --data '{"revision":2,"decision":"approved","reviewer":{"name":"Dr A. Example","credentials":"Haematologist"}}'

# 6. Publisher: publish revision 2
curl -s -X POST "$API/posts/$EID/publish" \
  -H "Authorization: Bearer $TWA_PUBLISHER_TOKEN" -H 'Content-Type: application/json' \
  --data '{"revision":2}'
# → {"post":{"status":"published","public_url":"https://twachennai.org/blog/carrier-screening-guide/",…}}

# 7. Later: take it down
curl -s -X POST "$API/posts/$EID/unpublish" \
  -H "Authorization: Bearer $TWA_PUBLISHER_TOKEN" -H 'Content-Type: application/json' \
  --data '{"reason":"Superseded by 2027 guidance"}'
```

TWA editors without command-line tools can do steps 4–7 at **`/journal-desk/`**. It is
a private, unlisted page where they paste their own token. The token is kept only for
that browser tab.

## 9. What readers get

- `/blog/` is the Journal landing page: a featured story, topic filters and story cards.
- `/blog/<slug>/` is the article, rendered by the server with title, description,
  canonical URL, Open Graph and Twitter tags, and JSON-LD (`Article`, plus `reviewedBy` when reviewed).
- `/blog/sitemap.xml` lists the published articles and is referenced from `robots.txt`.

## 10. Testing

```bash
npm run build
PHP_BIN=/path/to/php npm run test:api   # full connector + donation API suite (throwaway DB, mock tokens)
PHP_BIN=/path/to/php npm run test:e2e   # browser + real PHP: agent drafts → desk review/publish → reader pages → unpublish
npm run test:ui                          # browser tests against a mock server (needs Edge/Chrome)
npm run test:schema                      # TWA's bound JSON Schema + demo payloads
npm run test:kit                         # journal-kit's own consistency checks (contract, schemas, OpenAPI, PHP, types, styles)
```

`test:api` runs journal-kit's conformance suite (`packages/journal-kit/conformance/suite.mjs`) on TWA's configuration, plus TWA's own checks: journal tokens cannot reach payments, and the core and integration files are never served.
