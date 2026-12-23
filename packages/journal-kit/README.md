# journal-kit

A reusable journal (blog) module for small organisations. It covers articles in three layouts, interactive blocks, a draft → review → publish workflow, and a connector API that AI agents and staff use to submit content. Every site runs the same core. A site only adds its configuration and three small adapters.

| | |
|---|---|
| Kit version | **1.0.0** (`contract/contract.json` → `kit_version`) |
| Article schema | **1.0** (`schema_version`) |
| Connector API | **v1** (`api_version`) |
| Requirements | PHP 8.0+ (json, mbstring) for the server core. React 18+ for the components. Node 18.17+ for the build tools. |
| Worked examples | The host repository's `integrations/` (production sites) and `examples/` (a second, fictional site used to prove portability) |

## What is in the core, and what is not

The core holds everything that must work the same on every site. Anything that names a site, an organisation, a brand or a credential belongs to the site's integration. Nothing in this package, its docs included, names a particular site. The host repository's portability test checks this.

| Core (`packages/journal-kit/`) | Site integration (for example `integrations/<site>/`) |
|---|---|
| Article JSON Schema: fields, 14 block types, inline formatting, media rules | Branding: names, title suffix, Open Graph defaults, publisher, CSS token values |
| Interactive block definitions and their keyboard behaviour | Categories (topics), including which ones are sensitive |
| Layout presets (story, guide, event): palettes, hero defaults, requirements | Navigation: the journal path, desk path, API base and where links point |
| Publishing rules: roles, review policies, workflow, limits, error codes | Copy: every user-facing sentence that names the site |
| Connector contract (OpenAPI 3.1) | Database adapter (`Store`) |
| PHP core: validation, workflow, previews, page rendering, sitemap | Media adapter (`Media`): image folders, approved hosts, existence checks |
| React components: landing page, article, desk, blocks | Credentials adapter (`Credentials`): tokens and the preview secret, kept outside the web root |
| Stylesheet with `--jr-*` design tokens | Anything else the site does (payments, forms, other pages), which never touches the kit |
| Build tools and the conformance suite | |

## Layout of the package

```
contract/
  contract.json         the rules: versions, identifiers, limits, layouts, palettes, blocks, roles, workflow, errors
  article.schema.json   draft payload schema (JSON Schema 2020-12), generic across sites
  site.schema.json      schema for a site's site.json
  openapi.json          the connector API (OpenAPI 3.1)
  examples/             neutral example drafts, one per layout
php/                    server core (namespace JournalKit\, no Composer, no dependencies)
  autoload.php
  src/Kit.php           entry point: wires a Site to the site's Store, Media and Credentials
  src/{Store,Media,Credentials}.php   the three adapter interfaces a site implements
  src/{StaffStore,CredentialDirectory,MediaLibrary}.php   optional adapters for Blog Admin features
clients/php/JournalClient.php   reference client for a central console or agent runner
src/                    React core (TypeScript, client components) and styles.css
tools/kit.mjs           bindSchema, bindOpenApi, checkSite, installPhp, writePublicContract
tools/install.mjs       CLI: install the PHP core + bound contract into a static export
tools/bind-schema.mjs   CLI: print a site's bound draft schema (any stack)
conformance/suite.mjs   behaviour tests any implementation of the connector must pass
test/contract.test.mjs  the core's own consistency tests
docs/other-stacks.md    using the schema and contract from a different stack
```

`contract.json` is the single source of truth. The PHP core reads it at runtime, and the React core imports it. The schemas and OpenAPI file are checked against it by `test/contract.test.mjs`. That test confirms that blocks, layouts, routes, permissions, error codes, palette colours, TypeScript unions and version numbers all agree.

## The contract in brief

- **Drafts are structured data only.** No HTML, scripts or CSS. Rich text fields allow `**bold**`, `*italic*` and `[label](https://…)`. Images need alt text and come from the site's media folders or approved https hosts. SVG is never accepted.
- **Blocks:** `heading`, `paragraph`, `quote`, `image`, `gallery`, `list`, `checklist`, `faq`, `quiz`, `callout`, `timeline`, `highlights`, `cta`, `divider`. Four are interactive: `gallery` (lightbox), `checklist` (progress saved in the browser), `faq` (disclosure) and `quiz` (radio groups with announced feedback). Each one's keyboard behaviour is in `contract.json → blocks`.
- **Layouts:**
  - `story`: narrative, rose palette, immersive photo hero.
  - `guide`: practical guide with a contents menu. Always treated as sensitive.
  - `event`: needs `event.start_date`. Banner hero.

  Each article may override its palette (`sage`, `rose`, `ocean`, `sunrise`, `ink`) and hero style (`immersive`, `split`, `banner`, `typographic`).
- **Roles:**
  - `agent`: draft-only. Can create and revise drafts and request private previews.
  - `editor`: adds review and the featured flag.
  - `publisher`: adds publish and unpublish.

  Publishing needs a separate publisher credential.
- **Review:** under the default policy `all_agent`, every agent-written revision needs a human approval of that exact revision before it can be published. The alternative policy `agent_health` asks for approval only on sensitive content. Sensitive means any of: `health_content`, the guide layout, or a topic the site marks `sensitive`.
- **Safety in the workflow:**
  - Idempotent create and update keyed on `external_post_id`; `base_revision` prevents stale writes.
  - Revisions are immutable.
  - Previews are signed, expiring and never indexed.
  - Unpublished articles return 410. Changed slugs return 301.
  - Publishing checks that site images exist.

The full rules are in `contract.json → workflow.rules`. The error codes and their HTTP statuses are in `contract.json → errors`.

## Adding the journal to a site on the same stack (PHP + React)

Steps 1–5 are the whole integration. Nothing in the kit is edited.

**1. Add the package.** In a monorepo, use npm workspaces (`"workspaces": ["packages/*"]`). Next.js needs `transpilePackages: ['journal-kit']`, because the components ship as TypeScript source.

**2. Write `site.json`.** It must validate against `contract/site.schema.json`. Required keys are `kit` (a caret range such as `"^1.0.0"`), `site_id`, `name`, `journal_name`, `origin`, `paths.journal`, `paths.api`, `locale`, `time_zone`, `languages`, `topics`, `media.site_paths` and `seo.title_suffix`. Everything else is optional: `copy` overrides, `layouts` labels, `landing_cta`, `article_links`, `icons`, `data_element_id`, `storage_prefix`, `token_header`, `review.default_policy`. `site.json` is public; it ships to browsers. Never put secrets in it.

**3. Implement the three adapters** (PHP classes):

| Interface | What it does | Example implementations |
|---|---|---|
| `JournalKit\Store` | Posts, immutable revisions, reviews, slug redirects and audit entries, scoped to one site. `transaction()` must serialise writers and be all-or-nothing. The record shapes are documented in `php/src/Store.php`. | SQL tables via PDO; one JSON file with `flock` and an atomic rename |
| `JournalKit\Media` | Which site folders and remote hosts images may come from, and whether a site image exists. The core already enforces the universal media rules first. | Prefix checks against `site.json → media.site_paths`, then `is_file()` under the web root |
| `JournalKit\Credentials` | Resolve a bearer token to `{actor, role}`, and return the preview HMAC secret (≥ 32 characters). Store SHA-256 digests, not tokens; `JournalKit\Support\Digests::find()` does a constant-time lookup. | A PHP or JSON file outside the web root holding only the journal's token digests and preview secret |

**4. Wire the front controllers.** Build the kit once per request:

```php
require __DIR__ . '/vendor/journal-kit/php/autoload.php';
$site = JournalKit\Site::fromFile(__DIR__ . '/lib/site.json', [
    'base_url' => 'https://example.org',   // per environment
    'require_https' => true,
    'web_root' => dirname(__DIR__),        // finds {journal}/__shell/index.html and 404.html
    // optional: review_policy, preview_ttl_seconds, shell_file, not_found_file
]);
$kit = new JournalKit\Kit($site, new MyStore(), new MyMedia(), new MyCredentials());

$kit->handleApi(JournalKit\Http\Request::fromGlobals())->send();                  // {api}/…
$kit->handlePage('article', JournalKit\Http\Request::fromGlobals())->send();      // {journal}/{slug}/ (also: preview, sitemap)
```

`handleApi` turns `JournalKit\ApiError` into the JSON error envelope. Let other exceptions reach your own handler, and answer 500 there. Route `{journal}/{slug}/`, `{journal}/preview/` and `{journal}/sitemap.xml` to the page handler, which reuses the static article shell and adds per-article metadata. Deny web access to the integration and vendor folders: the installer writes a deny-all `.htaccess` into the vendor folder.

**5. Add the pages and the build step.**

```tsx
// {journal}/page.tsx
import JournalLanding from 'journal-kit/react/landing'
// {journal}/[slug]/page.tsx: export only the __shell page; PHP fills in each article
import JournalArticle from 'journal-kit/react/article'
// {desk}/page.tsx
import JournalDesk from 'journal-kit/react/desk'
// once, in the journal's layouts
import 'journal-kit/styles.css'

<JournalLanding site={site} />
```

Import each page's component from its own subpath. The `journal-kit/react` barrel exports all of them, so it would ship the desk's code to readers. After the static build, run the installer:

```sh
node node_modules/journal-kit/tools/install.mjs --site site.json --out out \
     --vendor api/vendor/journal-kit --public api/schema
```

It copies `php/` and `contract/` unchanged and writes the site-bound `journal-post.schema.json`, `journal-openapi.json` and `journal-contract.json` for agents. Most sites run it as their `postbuild` step, together with copying their own adapters and `site.json` next to the vendor folder.

### Theming

The components use only `jr-*` classes and `--jr-*` custom properties. Set the tokens on `:root` (or an ancestor). The kit's defaults sit on `:where(:root)`, so a site's values always win whatever the load order.

| Token | Used for |
|---|---|
| `--jr-font-sans`, `--jr-font-serif` | Body text and UI; headings |
| `--jr-ink`, `--jr-ink-muted`, `--jr-body`, `--jr-subtle` | Headings, secondary text, article body, captions |
| `--jr-surface`, `--jr-border`, `--jr-border-strong` | Cards, article background, outlines |
| `--jr-brand`, `--jr-brand-strong`, `--jr-brand-soft`, `--jr-brand-ink` | Buttons, active filters, eyebrows, the landing CTA; text on brand |
| `--jr-focus`, `--jr-focus-ring` | Focus outlines outside articles |
| `--jr-radius-sm`, `--jr-radius`, `--jr-radius-lg`, `--jr-radius-full` | Corners (set `--jr-radius-full` low for square buttons) |
| `--jr-shadow-sm`, `--jr-shadow-card`, `--jr-shadow-hover` | Elevation |
| `--jr-container`, `--jr-container-narrow`, `--jr-article-width`, `--jr-gutter` | Widths |
| `--jr-sticky-top` | Height of the site's sticky header (offsets the preview banner, contents menu and anchors) |
| `--jr-skeleton`, `--jr-skeleton-shine` | Loading placeholders |

Article palettes are part of the contract and look the same on every site. Their accents meet WCAG AA contrast on white and on their tint. A theme is usually a short file that maps the site's existing CSS variables onto these tokens.

## Using it from a different stack

Reuse the JSON Schema and the API contract, and write a thin adapter. See **[docs/other-stacks.md](docs/other-stacks.md)**. In short:

- Run `node tools/bind-schema.mjs site.json` to get your site's draft schema. Any JSON Schema 2020-12 validator can use it.
- `contract/openapi.json` (bound with `bindOpenApi`) defines the endpoints.
- `contract/contract.json` defines the rules the schema cannot express.
- Prove an implementation with `conformance/suite.mjs`.

To call a journal from a central console (for example a portal that manages several sites), `clients/php/JournalClient.php` is a dependency-free client. It checks that a credential belongs to the expected site, reports connection status, and retries only the calls that are safe to repeat.

## Conformance

`conformance/suite.mjs` registers `node:test` cases that drive a running connector over HTTP. It covers:

- auth and role limits
- idempotent creates and updates, and stale-write rejection
- preview privacy
- human review of agent-written revisions, publish, revise and unpublish
- slug redirects, validation and site scoping
- sensitive topics and the error envelope

Every case reads its paths, branding and categories from the `site.json` you pass. Expected statuses come from `contract.json → errors`.

```js
import { test, before } from 'node:test'
import { registerConformance } from 'journal-kit/conformance'

let server
before(async () => { server = await startMyServer() })   // throwaway store, mock tokens
registerConformance({
  site,                                   // your site.json
  server: () => server,                   // { base, tokens: { agent, agent2, editor, publisher } }
  examples: { story, guide, event },      // valid agent-written drafts; the story's hero image must exist
  approvedHost: 'media.example.net',      // an https host your Media adapter approves
  pages: true,                            // false if your server does not render the HTML pages
})
```

The suite requires the default `all_agent` review policy. Run it against a throwaway store with mock credentials, never against production. Run it for every site that uses the kit, and again before adopting a new kit release.

## Versioning

The kit has three version numbers, each with its own rules. All of them live in `contract/contract.json`, and `test/contract.test.mjs` checks that `package.json`, `Kit::VERSION`, `openapi.json` and this changelog agree.

**`kit_version`** follows semver. Sites declare a caret range in `site.json` (`"kit": "^1.0.0"`). The PHP `Site` class and `checkSite()` refuse to load a site whose range does not include the installed kit.

| Bump | When | Examples |
|---|---|---|
| Major | A site or client must change something | Removing or renaming a block, field, endpoint, error code, adapter method, component prop, required `site.json` key or `--jr-*` token; tightening validation on existing fields |
| Minor | Additions that existing sites and clients can ignore | A new optional block or field (which also bumps `schema_version`); a new endpoint, optional `site.json` key, copy key or token |
| Patch | Fixes with no contract change | Bug fixes, accessibility and style fixes, documentation |

**`schema_version`** is the version of the draft payload, which clients send in every draft. Additive changes publish a new minor schema version, and servers keep accepting the older ones listed in `schema_versions`. A breaking payload change is a new major schema version and a kit major release, with the old version accepted for at least one minor release while clients move.

**`api_version`** is part of the URL (`/v1`). A breaking API change ships under a new base path, and the old one keeps running until clients have moved.

**Release checklist:**
1. Update `contract.json`, the schemas, `openapi.json`, `Kit::VERSION`, `package.json` and `CHANGELOG.md` together.
2. Run `npm run test:kit`, then the integrations' suites.
3. Each site picks up the release by rebuilding. The installer copies the new core unchanged.

## Security notes

- Connector tokens are compared as SHA-256 digests in constant time. Authenticated calls over plain HTTP are refused when `require_https` is on.
- Every API response is `no-store` and `noindex`. Preview pages also send `Referrer-Policy: no-referrer`.
- Article JSON is injected into pages as an inert `application/json` script with `<`, `>`, `&` and quotes escaped. The components render text through a small, safe inline formatter. Links are limited to http(s), `mailto:`, `tel:`, in-page anchors and site-relative paths; nothing is rendered as raw HTML.
- A site's credentials adapter should read only the journal's own secrets, never payment or other application settings.
