# Drafting TWA Journal articles with an agent (Muse, Claude, others)

For whoever sets up an AI agent to draft articles for the TWA Journal, and for the agent itself.
The full API reference is [README.md](README.md); this page is the short, practical version.

## What an agent can and cannot do

| Can | Cannot |
|---|---|
| Read the site's options (`GET /capabilities`) | Publish, unpublish or approve anything |
| Create a draft, and save new revisions of it | Mark a story as featured |
| Make a private preview link to show a person | See or change donation or payment settings |
| Read the status and history of its drafts | Act for any site other than `twa-chennai` |

Every agent-written revision must be approved by a named TWA reviewer before a publisher can put it
live. Health content (guides, and the topics awareness, treatment, screening, nutrition and research)
is always reviewed. Readers never see a draft.

## Setup

1. TWA issues the agent its own credential (`node scripts/twa-secrets.mjs token agent <name>`) and
   adds the digest to `twa-private/journal.php` with `'site_id' => 'twa-chennai'`.
2. The agent sends it on every call: `Authorization: Bearer <token>`. Keep it in the agent's secret
   store, never in a prompt, a repository or a log.
3. Check it works:

```bash
curl -s https://twachennai.org/api/v1/capabilities -H "Authorization: Bearer $TWA_AGENT_TOKEN"
```

The answer lists the caller (`agent:<name>`, role `agent`), the layouts, palettes, hero styles,
blocks, topics and limits. **Read it at the start of every run** rather than hard-coding them.

## The contract

| What | Where |
|---|---|
| Article JSON Schema (2020-12, `schema_version` "1.0", bound to TWA) | `/api/schema/journal-post.schema.json` |
| API (OpenAPI 3.1) | `/api/schema/journal-openapi.json` |
| Rules: layouts, blocks, roles, limits, error codes | `/api/schema/journal-contract.json` |
| Smallest useful draft | [`/api/schema/examples/agent-minimal-draft.json`](../../public/api/schema/examples/agent-minimal-draft.json) |
| One full example per layout | `/api/schema/examples/demo-story.json`, `demo-guide.json`, `demo-event.json` |

The same contract is used by every site on journal-kit (TWA, and later BillBase and Karigar ERP
sites): only `site_id`, topics, languages and image folders differ, and `capabilities` reports them.

## Writing a draft

Content is structured data, not HTML. Text fields allow only `**bold**`, `*italic*` and
`[label](url)`. Raw HTML, scripts, styles and unknown blocks are rejected.

Choose a `layout`:

| Layout | Use for | Typical blocks |
|---|---|---|
| `story` | patient, family and community stories | paragraph, quote, image, gallery, highlights, cta |
| `guide` | awareness and how-to guides (always health content) | heading, paragraph, faq, checklist, quiz, callout |
| `event` | event write-ups | timeline, gallery, highlights, paragraph, cta |

Required: `schema_version`, `site_id`, `external_post_id`, `slug`, `title`, `summary`, `layout`,
`byline`, `blocks`. Strongly recommended: `topics`, `health_content`, `sources` (for anything
factual), `submitted_by` (`{"agent": "muse", "run_id": "<your run id>"}`) and `editor_notes`
(what the reviewer should check).

Rules agents must follow:

- **Use only facts TWA has given you.** Patient names, numbers, dates, quotes, costs and medical
  statements need a source in `sources` or a note in `editor_notes` saying where they came from.
- **Never invent figures** for `highlights` (patients helped, units of blood, amounts raised).
- **Images:** use paths TWA has provided (`/images/…`, `/journal-media/…`) or approved https hosts
  (see `capabilities`). Every image needs `alt` text describing it, or `decorative: true`.
- **Consent:** do not name or picture a patient unless TWA confirms consent.
- **Slugs** are lowercase words joined by hyphens; reserved and existing slugs are refused.

## The calls

```bash
API=https://twachennai.org/api/v1
AUTH="Authorization: Bearer $TWA_AGENT_TOKEN"

# 1. Create (safe to retry with the identical body: you get the same post back, "idempotent_replay": true)
curl -s -X POST $API/posts -H "$AUTH" -H "Content-Type: application/json" --data @draft.json

# 2. Revise: send the whole article again plus the revision you started from
jq '. + {base_revision: 1}' draft.json | curl -s -X PUT "$API/posts/muse:2026-12-blood-drive-thanks" \
  -H "$AUTH" -H "Content-Type: application/json" --data @-

# 3. Private preview link for a person (expires; never indexed)
curl -s -X POST "$API/posts/muse:2026-12-blood-drive-thanks/preview" -H "$AUTH" -H "Content-Type: application/json" --data '{}'

# 4. Status, revisions, reviews and what still blocks publishing
curl -s "$API/posts/muse:2026-12-blood-drive-thanks" -H "$AUTH"
```

`external_post_id` is yours to choose and must stay the same for the life of the article:
`<agent>:<stable id>` works well. It is how retries are recognised.

## Handling answers

Every answer is `{"ok": true, "data": …, "warnings": [...]}` or
`{"ok": false, "error": {"code": …, "message": …, "fields": [...]}}`.

| Code | Meaning | What the agent should do |
|---|---|---|
| `validation_failed` (422) | Fields are wrong; `fields[]` has JSON paths | Fix those fields and send again |
| `post_exists` (409) | That `external_post_id` already holds different content | Read it (`GET /posts/{id}`) and update it with `base_revision` instead |
| `stale_revision` (409) | Someone saved a newer revision (`current_revision`, `current_revision_by_name`) | Read the latest, re-apply your change to it, retry with that `base_revision`. Never overwrite blindly |
| `forbidden` (403) | Not allowed for an agent (publish, review, featured) | Stop; ask a person |
| `unauthorized` (401) | Token missing, wrong or revoked | Stop; ask TWA |
| `not_configured` (503) | The site's connector is switched off | Stop; ask TWA |
| network error, 5xx | Unknown outcome | Retry the **same** request; writes are idempotent |

`warnings` (for example health content without sources, an article with no topics, or a guide with too few headings) do not block saving;
mention them to the person you are working for.

## A system prompt fragment for the agent

> You draft articles for the TWA Chennai Journal through its API. You can only create and revise
> drafts and make preview links; a TWA editor reviews and a TWA publisher publishes. Read
> `/capabilities` first and follow its layouts, blocks, topics and limits. Write plain text with only
> \*\*bold\*\*, \*italic\* and [links](url). Use only facts, numbers, names and quotes that TWA has given
> you, list your sources, and say in `editor_notes` what a reviewer must check. Never invent figures,
> medical claims or patient details. Keep one `external_post_id` per article and always send
> `base_revision` when revising. If you get `stale_revision`, re-read and merge; never overwrite.
> When done, share the preview link and say which revision it shows.
