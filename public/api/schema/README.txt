TWA Chennai Journal connector - API v1
=======================================

Base URL      https://twachennai.org/api/v1
Site ID       twa-chennai
Schema        /api/schema/journal-post.schema.json   (JSON Schema 2020-12, schema_version "1.0")
API contract  /api/schema/journal-openapi.json       (OpenAPI 3.1, api_version "v1")
Rules         /api/schema/journal-contract.json      (layouts, blocks, roles, limits, error codes)
              These three files are generated at build time by journal-kit from TWA's
              site configuration; GET /api/v1/capabilities reports the same values live.
Examples      /api/schema/examples/demo-story.json
              /api/schema/examples/demo-guide.json
              /api/schema/examples/demo-event.json

Authentication
  Authorization: Bearer <token issued by TWA>      (HTTPS only)
  Roles: agent (drafts + private previews only), editor (+ review, featured),
         publisher (+ publish / unpublish). Ask TWA for a credential.

Start here
  GET  /api/v1/capabilities            your role, permissions, layouts, blocks, limits
  POST /api/v1/posts                   create a draft (idempotent on external_post_id + content)
  PUT  /api/v1/posts/{id}              new revision; send base_revision (409 stale_revision if outdated)
  POST /api/v1/posts/{id}/preview      private, expiring preview link
  GET  /api/v1/posts/{id}              status, revisions, reviews, publish_blockers

Rules
  Structured content only: no HTML, JavaScript or CSS. Inline text supports **bold**,
  *italic* and [label](https://...). Images need alt text. Agent-written revisions are
  published only after a TWA editor approves that exact revision.

Responses
  {"ok":true,"data":{...},"warnings":[...]}   or   {"ok":false,"error":{"code":"...","message":"..."}}

Full guide: docs/journal-connector/README.md in the TWA site repository (ask TWA for a copy).
