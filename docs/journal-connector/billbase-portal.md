# BillBase Blog Portal ↔ TWA Journal: integration and pairing

For the developers who build the Blog Portal inside BillBase, and for the TWA admin who issues its
credentials.

## Status (23 December 2026)

| | |
|---|---|
| TWA side (API, adapter, Blog Admin) | **Done and tested** against the documented contract |
| Reference client for BillBase (PHP) | **Done and tested**: `packages/journal-kit/clients/php/JournalClient.php` |
| BillBase Blog Portal | **Not built.** The BillBase repository (`main` at 793d0e9) has no portal or connector code yet |
| Live connection | **Not paired.** No BillBase credential exists on the TWA server, and production `twa-private/` is not configured yet |

So this is a **tested connector, not a live BillBase connection.** The tests run the reference client
and a simulated portal credential against the real TWA PHP API on a throwaway database
(`tests/client.test.mjs`, `tests/admin.test.mjs`, `tests/e2e-php.test.mjs`). Nothing has talked to a
real BillBase instance.

## Who holds the record

The **TWA site is the single authoritative record** for every TWA post: its content, every revision,
reviews, publish state and the activity log live in TWA's database. BillBase is a console and client:

- BillBase keeps, per site: `site_id` (`twa-chennai`), API base URL, credential references.
- BillBase keeps, per post: `external_post_id` and, for display only, the last `latest_revision`,
  `published_revision`, `status` and `schema_version` it read.
- Before editing, BillBase re-reads the post (`GET /posts/{id}`) and saves with `base_revision`.
  It never treats its cached copy as the truth, so the two consoles cannot drift.

Edits made in TWA's own Blog Admin (`/journal-desk/`) and in BillBase land on the same record and
the same revision history, each revision named by who made it ("BillBase Blog Portal", "Esha
Editor"…). Readers keep seeing the published revision while a new one is drafted and reviewed.

## Identifiers

| Field | Value |
|---|---|
| `site_id` | `twa-chennai` (checked on every call; a credential for another site is refused) |
| `external_post_id` | chosen by the creator and never changed. BillBase uses `billbase:<BillBase post id>` |
| `schema_version` | `"1.0"` (listed in `capabilities.schema_versions`) |
| revision | integer, starts at 1; every save adds one; publish and review name an exact revision |

## Credentials and permissions

TWA issues BillBase **two** site-scoped credentials, so drafting never carries publish rights:

| Actor | Role | Used for |
|---|---|---|
| `portal:billbase` | agent | listing, reading, drafting, revising, previews: everything by default, including drafts written by Muse, Claude or other agents through BillBase |
| `portal:billbase-publisher` | publisher | only when a human with publish rights in BillBase presses Approve, Publish or Unpublish |

Neither credential can see or change donation or payment settings: those live in a separate
config file and API that the journal code cannot read. Both appear in TWA's Blog Admin →
Connections with their last-seen time.

BillBase must keep the tokens server-side (encrypted settings), send them only over HTTPS, never
put them in the browser, and record which BillBase user triggered each publisher call. Agent text
relayed by BillBase must carry `submitted_by.agent`, so TWA's review rule still applies to it.

## The calls BillBase needs (with the reference client)

```php
use JournalKit\Client\JournalClient;

$draft = new JournalClient('https://twachennai.org/api/v1', $secrets->get('twa.portal'), 'twa-chennai');
$pub   = new JournalClient('https://twachennai.org/api/v1', $secrets->get('twa.portal_publisher'), 'twa-chennai');

$draft->connectionStatus();            // badge: connected / credential_rejected / unreachable / site_not_configured
$draft->capabilities();                // layouts, blocks, topics, limits, schema versions: build the editor from these
$draft->listPosts();                   // list view (status, latest/published revision, blockers)
$draft->getPost($id);                  // detail + revision history + reviews
$draft->createDraft($article);         // safe to retry: identical body → same post (idempotent_replay)
$draft->update($id, $article, $base);  // stale_revision if someone saved first
$draft->preview($id);                  // signed, expiring private preview URL
$pub->review($id, $rev, 'approved', ['name' => $user->name, 'credentials' => 'Editor, TWA']);
$pub->publish($id, $rev);              // review_required until a human approved that revision
$pub->unpublish($id, 'Reason');
```

The client retries network errors, 429 and 5xx with the same body (every write is idempotent for an
identical body), and throws `JournalClientException` with the contract's `errorCode`, HTTP `status`
and `details`.

## Errors and connection status in the BillBase UI

| What the client reports | Show in BillBase |
|---|---|
| `connected` | "Connected to TWA Journal as BillBase Blog Portal (agent)" |
| `credential_rejected` (401) | "TWA did not accept this credential. Ask the TWA admin to check or reissue it." |
| `unreachable` | "Cannot reach twachennai.org. Nothing was changed; try again." |
| `site_not_configured` (503) | "TWA's Journal is switched off on the server." |
| `site_mismatch` | "This credential belongs to a different site." |
| `validation_failed` (422) | Mark each field from `details.fields[].path` |
| `stale_revision` (409) | "Revision N by NAME was saved after you opened this." Offer *load latest* or *save mine on top* (re-read, then save with the new `base_revision`) |
| `post_exists` (409) | The id is taken by different content: open that post instead |
| `review_required` (409) | "A TWA reviewer must approve revision N first." |
| `forbidden` (403) | "This BillBase credential cannot do that (publishing needs the publisher credential)." |

TWA's own Blog Admin shows the same codes in plain words, and lists the portal under Connections
as *Connected*, *Idle* or *Never connected*.

## What remains for live pairing (in order)

1. **TWA production is configured** (see `DEPLOYMENT.md`): `twa-private/` with `site.php`,
   `journal.php`, `donations.php`; the first Blog Admin account bootstrapped. Today production answers
   `503 not_configured`.
2. **BillBase builds the Blog Portal**: a sites settings screen, a posts list, an editor driven by
   `capabilities`, and preview/review/publish actions, using `JournalClient.php` (or an equivalent
   client that follows this page). Store the credentials encrypted. Run the BillBase-side tests against
   a local TWA (`npm run local` in this repository gives one, with a `portal:billbase-local` credential).
3. **TWA issues the two credentials**: `node scripts/twa-secrets.mjs token agent billbase` and
   `… token publisher billbase-publisher`. Paste the digests into `twa-private/journal.php` (entries
   already in `deploy/twa-private.example/journal.php`). Give the plain tokens to BillBase's admin once,
   over a private channel.
4. **Pairing check** (ideally on a staging copy of TWA first):
   - BillBase shows *Connected* for both credentials; TWA's Blog Admin → Connections shows both with a
     recent last-seen time.
   - Create a draft titled `[PAIRING TEST] …` from BillBase, open its preview, edit it in TWA's Blog
     Admin, then save in BillBase from the old copy and confirm BillBase reports the stale edit.
   - Do **not** publish the pairing draft on production; publish and unpublish it on staging only.
5. **Decide who in BillBase may use the publisher credential**, and record it in TWA's handbook.

Karigar ERP and future sites pair the same way: their own `site_id`, their own two credentials, the
same contract and client.
