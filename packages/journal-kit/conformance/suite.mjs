// journal-kit conformance suite (node:test). Runs against any running implementation of the
// connector contract — the bundled PHP core or a thin adapter on another stack — and checks
// the behaviour the contract promises: auth and roles, idempotent drafts, stale-write
// rejection, private previews, human review of agent-written content, publish / unpublish,
// redirects, validation and the error envelope.
//
//   import { test } from 'node:test'
//   import { registerConformance } from 'journal-kit/conformance'
//   registerConformance({
//     site,                                   // the site's site.json (object)
//     server: () => ({ base, tokens }),       // read when the tests run (after your before() hook)
//     examples: { story, guide, event },      // valid agent-written drafts for this site
//     approvedHost: 'images.example.org',     // an https media host the server approves
//     pages: true,                            // the server also renders the journal's HTML pages
//     skip: false,                            // or a reason string
//   })
//
// tokens = { agent, agent2, editor, publisher } — two different agent actors, one editor, one publisher.
// The story example needs an existing site-path hero image (publishing checks it exists).
// The suite creates posts, so point it at a throwaway store. It never needs real credentials.
import { test as nodeTest } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { deflateSync } from 'node:zlib'

const contract = JSON.parse(readFileSync(new URL('../contract/contract.json', import.meta.url), 'utf8'))

/** PHP htmlspecialchars(ENT_QUOTES) equivalent, for matching server-rendered tags. */
const h = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;')
const re = (s) => new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
const enc = encodeURIComponent

/** A small PNG of one random colour: every call is a different image. */
function png(size = 32) {
  const crc = (buf) => {
    let c = ~0
    for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1 }
    return ~c >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, 2, 0, 0, 0], 8)
  const line = Buffer.concat([Buffer.from([0]), ...Array(size).fill(randomBytes(3))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(size).fill(line)))), chunk('IEND', Buffer.alloc(0))])
}

export function registerConformance({ site, server, examples, approvedHost, pages = true, skip = false, test = nodeTest, label }) {
  const name = label ?? site.site_id
  const t = (title, fn) => test(`[conformance:${name}] ${title}`, { skip }, fn)
  const api = site.paths.api.replace(/\/$/, '')
  const journal = site.paths.journal.replace(/\/$/, '')
  const articlePath = (slug) => `${journal}/${slug}${site.paths.trailing_slash === false ? '' : '/'}`
  const { story: STORY, guide: GUIDE, event: EVENT } = examples
  const SID = enc(STORY.external_post_id)
  const run = randomBytes(3).toString('hex')
  const sensitiveTopic = site.topics.find((x) => x.sensitive)?.id
  const plainTopic = site.topics.find((x) => !x.sensitive)?.id

  async function req(method, path, { token, body, raw, headers = {} } = {}) {
    const { base } = server()
    const hd = { Accept: 'application/json', ...headers }
    if (token) hd.Authorization = `Bearer ${token}`
    let payload
    if (raw !== undefined) { payload = raw; hd['Content-Type'] = 'application/json' }
    else if (body !== undefined) { payload = JSON.stringify(body); hd['Content-Type'] = 'application/json' }
    const res = await fetch(base + path, { method, headers: hd, body: payload, redirect: 'manual' })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* HTML page */ }
    return { status: res.status, json, text, headers: res.headers }
  }
  const T = () => server().tokens
  const call = (method, path, opts) => req(method, api + path, opts)
  /** The error envelope, with the status the contract assigns to the code. */
  function expectError(r, code, msg = '') {
    assert.equal(r.status, contract.errors[code], `${msg} expected ${code} (${contract.errors[code]}), got ${r.status}: ${r.text.slice(0, 300)}`)
    assert.equal(r.json?.ok, false, msg)
    assert.equal(r.json.error.code, code, msg)
    assert.equal(typeof r.json.error.message, 'string', msg)
  }
  const variant = (id, patch) => ({ ...STORY, external_post_id: `conformance:${run}-${id}`, slug: `conformance-${run}-${id}`, ...patch })
  const human = (id, patch) => { const v = variant(id, patch); delete v.submitted_by; return v }
  const vid = (id) => enc(`conformance:${run}-${id}`)

  /* ── Auth, roles and capabilities ── */

  t('rejects missing and unknown tokens with 401 and the error envelope', async () => {
    expectError(await call('GET', '/capabilities'), 'unauthorized')
    expectError(await call('GET', '/capabilities', { token: `unknown_${randomBytes(24).toString('base64url')}` }), 'unauthorized')
  })

  t('capabilities describe the caller, the site and the contract', async () => {
    const r = await call('GET', '/capabilities', { token: T().agent })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.ok, true)
    const d = r.json.data
    assert.equal(d.api_version, contract.api_version)
    assert.equal(d.kit.version.split('.')[0], contract.kit_version.split('.')[0], 'same kit major version')
    assert.deepEqual(d.schema_versions, contract.schema_versions)
    assert.equal(d.site_id, site.site_id)
    assert.equal(d.journal_name, site.journal_name)
    assert.deepEqual(d.topics, site.topics.map((x) => x.id))
    assert.deepEqual(d.health_topics, site.topics.filter((x) => x.sensitive).map((x) => x.id))
    assert.deepEqual(d.layouts.map((l) => l.id), Object.keys(contract.layouts))
    assert.deepEqual(d.block_types, Object.keys(contract.blocks))
    assert.deepEqual(d.roles, contract.roles)
    assert.equal(d.caller.role, 'agent')
    assert.deepEqual(d.caller.permissions, contract.roles.agent)
    assert.ok(!d.caller.permissions.includes('posts.publish') && !d.caller.permissions.includes('posts.review'), 'agents are draft-only')
  })

  /* ── Image library (optional: capabilities → media.upload) ── */

  const upload = async (token, bytes, { name = 'photo.png', type = 'image/png', ...fields } = {}) => {
    const form = new FormData()
    const headers = { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    for (const [k, v] of Object.entries(fields)) form.set(k, v)
    if (bytes) form.set('image', new Blob([bytes], { type }), name)
    const res = await fetch(server().base + api + '/media', { method: 'POST', headers, body: form })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* not JSON */ }
    return { status: res.status, json, text, headers: res.headers }
  }
  const library = async () => (await call('GET', '/capabilities', { token: T().editor })).json.data.media.upload

  t('a site without an image library says so, and only then', async () => {
    if (await library()) return
    expectError(await call('GET', '/media', { token: T().editor }), 'not_found')
    expectError(await upload(T().editor, png()), 'not_found')
  })

  t('an uploaded image is served by the site, stored once, and an article can use it', async () => {
    const lib = await library()
    if (!lib) return
    assert.ok(lib.max_bytes > 0 && lib.types.includes('image/png'))
    const bytes = png()
    const a = await upload(T().editor, bytes, { alt: 'A plain colour', site_id: site.site_id })
    assert.equal(a.status, 201, a.text)
    const m = a.json.data.media
    assert.equal(a.json.data.duplicate, false)
    assert.ok(site.media.site_paths.some((p) => m.path.startsWith(p)), m.path)
    assert.deepEqual([m.width, m.height, m.bytes, m.mime, m.alt], [32, 32, bytes.length, 'image/png', 'A plain colour'])
    const served = await fetch(server().base + m.path)
    assert.equal(served.status, 200)
    assert.deepEqual(Buffer.from(await served.arrayBuffer()), bytes)
    const again = await upload(T().publisher, bytes, { name: 'other-name.png' })
    assert.equal(again.status, 200)
    assert.equal(again.json.data.duplicate, true)
    assert.equal(again.json.data.media.id, m.id)

    const draft = human('library-image', { hero: { image: { src: m.path, alt: 'A plain colour' } } })
    assert.equal((await call('POST', '/posts', { token: T().editor, body: draft })).status, 201)
    const listed = (await call('GET', '/media', { token: T().agent })).json.data.media.filter((x) => x.id === m.id)
    assert.equal(listed.length, 1)
    assert.deepEqual(listed[0].used_by, { [draft.external_post_id]: draft.title })
    const inUse = await call('DELETE', `/media/${m.id}`, { token: T().editor })
    expectError(inUse, 'media_in_use')
    assert.deepEqual(inUse.json.error.posts, [draft.external_post_id])
    assert.equal((await call('POST', `/posts/${vid('library-image')}/publish`, { token: T().publisher, body: { revision: 1 } })).status, 200)
    // Free in the draft, but still on the live page.
    assert.equal((await call('PUT', `/posts/${vid('library-image')}`, { token: T().editor, body: { ...human('library-image', {}), base_revision: 1 } })).status, 200)
    expectError(await call('DELETE', `/media/${m.id}`, { token: T().editor }), 'media_in_use')
    assert.equal((await call('POST', `/posts/${vid('library-image')}/publish`, { token: T().publisher, body: { revision: 2 } })).status, 200)
    assert.equal((await call('PUT', `/media/${m.id}`, { token: T().editor, body: { alt: 'Another text', site_id: site.site_id } })).json.data.media.alt, 'Another text')
    assert.equal((await call('DELETE', `/media/${m.id}`, { token: T().editor })).status, 200)
    assert.notEqual((await fetch(server().base + m.path)).status, 200)
    expectError(await call('DELETE', `/media/${m.id}`, { token: T().editor }), 'not_found')
  })

  t('the library takes images only, by their bytes, from people of this site', async () => {
    const lib = await library()
    if (!lib) return
    const count = async () => (await call('GET', '/media', { token: T().editor })).json.data.media.length
    const before = await count()
    expectError(await upload(null, png()), 'unauthorized')
    expectError(await upload(T().agent, png()), 'forbidden')
    expectError(await upload(T().editor, png(), { site_id: 'another-site' }), 'site_mismatch')
    expectError(await upload(T().editor, null), 'validation_failed')
    expectError(await upload(T().editor, Buffer.from('<?php echo 1;')), 'validation_failed')
    expectError(await upload(T().editor, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), { name: 'a.svg', type: 'image/svg+xml' }), 'validation_failed')
    expectError(await upload(T().editor, png(8)), 'validation_failed')
    expectError(await call('POST', '/media', { token: T().editor, body: { image: 'x' } }), 'unsupported_media_type')
    expectError(await call('PUT', '/media/unknown', { token: T().editor, body: { alt: 'x' } }), 'not_found')
    assert.equal(await count(), before)
    // A script behind an image header is stored as an image, under a name of the site's own.
    const poly = await upload(T().editor, Buffer.concat([png(), Buffer.from('<?php echo 7*6;')]), { name: '../../x.php' })
    assert.equal(poly.status, 201, poly.text)
    assert.match(poly.json.data.media.path, /\/[a-f0-9]+\.png$/)
    assert.equal((await call('DELETE', `/media/${poly.json.data.media.id}`, { token: T().publisher })).status, 200)
  })

  /* ── Drafts: create, retry, stale writes ── */

  t('agent creates a draft; an identical retry returns the same post', async () => {
    const a = await call('POST', '/posts', { token: T().agent, body: STORY })
    assert.equal(a.status, 201, a.text)
    assert.equal(a.json.data.post.latest_revision, 1)
    assert.equal(a.json.data.post.status, 'draft')
    assert.equal(a.json.data.post.revisions[0].actor_role, 'agent')
    if (STORY.submitted_by?.agent) assert.equal(a.json.data.post.revisions[0].submitted_by.agent, STORY.submitted_by.agent)
    const b = await call('POST', '/posts', { token: T().agent, body: STORY })
    assert.equal(b.status, 200)
    assert.equal(b.json.data.idempotent_replay, true)
    const list = await call('GET', '/posts', { token: T().agent })
    assert.equal(list.json.data.posts.filter((p) => p.external_post_id === STORY.external_post_id).length, 1)
  })

  t('creating an existing external_post_id with different content is a conflict', async () => {
    expectError(await call('POST', '/posts', { token: T().agent, body: { ...STORY, title: `${STORY.title} (different)` } }), 'post_exists')
  })

  t('updates need base_revision; a retried update is idempotent; a stale write is rejected', async () => {
    const body = { ...STORY, dek: `${STORY.dek ?? ''} Second revision.`.trim(), base_revision: 1 }
    const u = await call('PUT', `/posts/${SID}`, { token: T().agent, body })
    assert.equal(u.status, 200, u.text)
    assert.equal(u.json.data.revision, 2)
    const retry = await call('PUT', `/posts/${SID}`, { token: T().agent, body })
    assert.equal(retry.status, 200)
    assert.equal(retry.json.data.idempotent_replay, true)
    assert.equal(retry.json.data.revision, 2)
    const stale = await call('PUT', `/posts/${SID}`, { token: T().agent2, body: { ...STORY, title: `${STORY.title} (conflicting)`, base_revision: 1 } })
    expectError(stale, 'stale_revision')
    assert.equal(stale.json.error.current_revision, 2)
    expectError(await call('PUT', `/posts/${SID}`, { token: T().agent, body: { ...STORY } }), 'validation_failed', 'missing base_revision')
    const s = await call('GET', `/posts/${SID}`, { token: T().agent })
    assert.equal(s.json.data.revisions.length, 2)
  })

  t('agents and editors cannot publish; agents cannot review', async () => {
    expectError(await call('POST', `/posts/${SID}/publish`, { token: T().agent, body: { revision: 2 } }), 'forbidden')
    expectError(await call('POST', `/posts/${SID}/unpublish`, { token: T().agent, body: {} }), 'forbidden')
    expectError(await call('POST', `/posts/${SID}/publish`, { token: T().editor, body: { revision: 2 } }), 'forbidden')
    const rv = await call('POST', `/posts/${SID}/review`, { token: T().agent, body: { revision: 2, decision: 'approved', reviewer: { name: 'Self' } } })
    expectError(rv, 'forbidden')
    assert.equal(rv.json.error.required_permission, 'posts.review')
  })

  /* ── Preview privacy ── */

  t('previews need a signed link; drafts stay out of public lists, pages and the sitemap', async () => {
    const p = await call('POST', `/posts/${SID}/preview`, { token: T().agent, body: {} })
    assert.equal(p.status, 200, p.text)
    const url = new URL(p.json.data.url)
    assert.equal(url.pathname, articlePath('preview'))
    const token = url.searchParams.get('token')
    assert.ok(token && token.length > 20)
    const viaApi = await call('GET', `/public/preview?token=${enc(token)}`)
    assert.equal(viaApi.status, 200, viaApi.text)
    assert.equal(viaApi.json.data.post.preview.revision, 2)
    expectError(await call('GET', `/public/preview?token=${enc(token.slice(0, -2) + 'xx')}`), 'preview_invalid')
    expectError(await call('GET', `/public/posts/${STORY.slug}`), 'not_found')
    const list = await call('GET', '/public/posts')
    assert.ok(!list.json.data.posts.some((x) => x.slug === STORY.slug))
    if (pages) {
      const page = await req('GET', url.pathname + url.search)
      assert.equal(page.status, 200)
      assert.match(page.headers.get('x-robots-tag') ?? '', /noindex/)
      assert.match(page.headers.get('cache-control') ?? '', /no-store/)
      assert.match(page.text, /<meta name="robots" content="noindex, nofollow, noarchive"\/>/)
      assert.match(page.text, re(`id="${site.data_element_id ?? 'journal-kit-data'}"`))
      const tampered = await req('GET', `${url.pathname}?token=${enc(token.slice(0, -2) + 'xx')}`)
      assert.equal(tampered.status, 403)
      assert.doesNotMatch(tampered.text, re(h(STORY.title)))
      assert.equal((await req('GET', articlePath(STORY.slug))).status, 404)
      assert.doesNotMatch((await req('GET', `${journal}/sitemap.xml`)).text, re(STORY.slug))
    }
  })

  /* ── Review → publish → revise → unpublish ── */

  t('agent-written content needs a human approval of that exact revision before publishing', async () => {
    expectError(await call('POST', `/posts/${SID}/publish`, { token: T().publisher, body: { revision: 2 } }), 'review_required')
    const rv = await call('POST', `/posts/${SID}/review`, { token: T().editor, body: { revision: 2, decision: 'approved', reviewer: { name: 'Conformance Reviewer', credentials: 'Editor (test)' } } })
    assert.equal(rv.status, 200, rv.text)
    assert.equal(rv.json.data.review.latest_revision_decision.decision, 'approved')
    expectError(await call('POST', `/posts/${SID}/publish`, { token: T().publisher, body: { revision: 1 } }), 'stale_revision')
    const pub = await call('POST', `/posts/${SID}/publish`, { token: T().publisher, body: { revision: 2 } })
    assert.equal(pub.status, 200, pub.text)
    assert.equal(pub.json.data.post.status, 'published')
    const again = await call('POST', `/posts/${SID}/publish`, { token: T().publisher, body: { revision: 2 } })
    assert.equal(again.json.data.unchanged, true)
  })

  t('a published article is public with the site\'s canonical URL, branding and metadata', async () => {
    const { base } = server()
    const one = await call('GET', `/public/posts/${STORY.slug}`)
    assert.equal(one.status, 200, one.text)
    const post = one.json.data.post
    assert.equal(post.url, base + articlePath(STORY.slug))
    assert.equal(post.ai_assisted, true)
    assert.equal(post.review.name, 'Conformance Reviewer')
    assert.equal(post.editor_notes, undefined, 'private notes are never public')
    const list = await call('GET', '/public/posts')
    assert.equal(list.json.data.posts[0].slug, STORY.slug)
    assert.equal(list.json.data.posts[0].blocks, undefined, 'cards carry no blocks')
    if (pages) {
      const page = await req('GET', articlePath(STORY.slug))
      assert.equal(page.status, 200)
      const title = STORY.seo?.title ?? STORY.title
      assert.match(page.text, re(`<link rel="canonical" href="${h(base + articlePath(STORY.slug))}"/>`))
      assert.match(page.text, re(`<title>${h(title + (site.seo.title_suffix ?? ''))}</title>`))
      assert.match(page.text, re(`<meta property="og:title" content="${h(title)}"/>`))
      assert.match(page.text, re(`<meta property="og:site_name" content="${h(site.seo.site_name ?? site.name)}"/>`))
      const img = STORY.seo?.social_image?.src ?? STORY.hero?.image?.src
      if (img) assert.match(page.text, re(`<meta property="og:image" content="${h(img.startsWith('/') ? base + img : img)}"/>`))
      assert.match(page.text, /<meta name="robots" content="index, follow/)
      assert.match(page.text, /application\/ld\+json/)
      assert.match(page.text, re(`"name":${JSON.stringify(site.seo.publisher?.name ?? site.name).replace(/\//g, '\\/')}`))
      assert.equal((page.text.match(/<title>/g) ?? []).length, 1, 'exactly one <title>')
      assert.equal((page.text.match(/rel="canonical"/g) ?? []).length, 1, 'exactly one canonical')
      assert.equal((await req('GET', `${journal}/${STORY.slug}`)).status, 301, 'trailing slash redirect')
      assert.match((await req('GET', `${journal}/sitemap.xml`)).text, re(`<loc>${base}${articlePath(STORY.slug)}</loc>`))
    }
  })

  t('revising a published article keeps the public version until the new revision is approved', async () => {
    const revised = `${STORY.title} (revised)`
    const u = await call('PUT', `/posts/${SID}`, { token: T().agent, body: { ...STORY, title: revised, base_revision: 2 } })
    assert.equal(u.json.data.revision, 3)
    const s = await call('GET', `/posts/${SID}`, { token: T().agent })
    assert.equal(s.json.data.status, 'published')
    assert.equal(s.json.data.published_revision, 2)
    assert.equal(s.json.data.has_unpublished_changes, true)
    assert.notEqual((await call('GET', `/public/posts/${STORY.slug}`)).json.data.post.title, revised)
    expectError(await call('POST', `/posts/${SID}/publish`, { token: T().publisher, body: { revision: 3 } }), 'review_required')
    await call('POST', `/posts/${SID}/review`, { token: T().publisher, body: { revision: 3, decision: 'approved', reviewer: { name: 'Conformance Reviewer' } } })
    assert.equal((await call('POST', `/posts/${SID}/publish`, { token: T().publisher, body: { revision: 3 } })).status, 200)
    assert.equal((await call('GET', `/public/posts/${STORY.slug}`)).json.data.post.title, revised)
  })

  t('unpublishing takes the article offline (410) and is idempotent', async () => {
    const u = await call('POST', `/posts/${SID}/unpublish`, { token: T().publisher, body: { reason: 'Conformance test' } })
    assert.equal(u.status, 200, u.text)
    expectError(await call('GET', `/public/posts/${STORY.slug}`), 'gone')
    assert.equal((await call('POST', `/posts/${SID}/unpublish`, { token: T().publisher, body: {} })).json.data.unchanged, true)
    if (pages) {
      assert.equal((await req('GET', articlePath(STORY.slug))).status, 410)
      assert.doesNotMatch((await req('GET', `${journal}/sitemap.xml`)).text, re(STORY.slug))
    }
  })

  /* ── Validation, site scoping and safety ── */

  t('rejects raw HTML, script links, CSS, unknown blocks, bad media, unknown topics and other sites', async () => {
    const sitePath = site.media.site_paths[0]
    const cases = [
      ['html', { blocks: [{ type: 'paragraph', text: 'Hi <img src=x onerror=alert(1)>' }] }, 'validation_failed'],
      ['jslink', { blocks: [{ type: 'paragraph', text: 'See [this](javascript:alert(1))' }] }, 'validation_failed'],
      ['css', { style: 'body{display:none}' }, 'validation_failed'],
      ['unknown-block', { blocks: [{ type: 'html', html: '<b>x</b>' }] }, 'validation_failed'],
      ['bad-host', { hero: { image: { src: 'https://evil.example.com/x.jpg', alt: 'x' } } }, 'validation_failed'],
      ['svg', { hero: { image: { src: `${sitePath}x.svg`, alt: 'x' } } }, 'validation_failed'],
      ['outside-media', { hero: { image: { src: '/not-a-media-folder/x.jpg', alt: 'x' } } }, 'validation_failed'],
      ['no-alt', { blocks: [{ type: 'image', image: { src: `${sitePath}x.jpg` } }] }, 'validation_failed'],
      ['event-no-date', { layout: 'event', event: undefined }, 'validation_failed'],
      ['unknown-topic', { topics: ['conformance-unknown-topic'] }, 'validation_failed'],
      ['unknown-language', { language: 'xx' }, 'validation_failed'],
      ['reserved-slug', { slug: contract.reserved_slugs[0] }, 'validation_failed'],
      ['other-site', { site_id: 'conformance-other-site' }, 'site_mismatch'],
    ]
    for (const [id, patch, code] of cases) {
      const r = await call('POST', '/posts', { token: T().agent, body: JSON.parse(JSON.stringify(variant(id, patch))) })
      expectError(r, code, id)
      if (code === 'validation_failed') assert.ok(Array.isArray(r.json.error.fields) && r.json.error.fields.length > 0, `${id} has field errors`)
    }
    const ok = await call('POST', '/posts', { token: T().agent, body: variant('approved-host', { hero: { image: { src: `https://${approvedHost}/a.jpg`, alt: 'A photo' } } }) })
    assert.equal(ok.status, 201, ok.text)
  })

  t('slugs are unique; agents cannot set the featured story but editors can', async () => {
    expectError(await call('POST', '/posts', { token: T().agent, body: variant('dup-slug', { slug: STORY.slug }) }), 'slug_taken')
    const f = await call('POST', '/posts', { token: T().agent, body: variant('featured', { featured: true }) })
    assert.equal(f.status, 201, f.text)
    assert.equal(f.json.data.post.featured, false)
    assert.ok(f.json.warnings.some((w) => w.path === '$.featured'))
    const e = await call('PUT', `/posts/${vid('featured')}`, { token: T().editor, body: { ...variant('featured', {}), featured: true, base_revision: 1 } })
    assert.equal(e.json.data.post.featured, true)
  })

  t('guides and the site\'s sensitive topics count as health content; layouts are kept', async () => {
    const g = await call('POST', '/posts', { token: T().agent, body: GUIDE })
    assert.equal(g.status, 201, g.text)
    assert.equal(g.json.data.post.review.required, true)
    assert.equal(g.json.data.post.review.health_content, true)
    const e = await call('POST', '/posts', { token: T().agent2, body: EVENT })
    assert.equal(e.status, 201, e.text)
    assert.equal(e.json.data.post.layout, 'event')
    if (sensitiveTopic) {
      const s = await call('POST', '/posts', { token: T().agent, body: variant('sensitive', { topics: [sensitiveTopic], health_content: false }) })
      assert.equal(s.status, 201, s.text)
      assert.equal(s.json.data.post.review.health_content, true, `${sensitiveTopic} is a sensitive topic for ${site.site_id}`)
    }
    if (plainTopic) {
      const p = await call('POST', '/posts', { token: T().agent, body: variant('plain', { topics: [plainTopic], health_content: false }) })
      assert.equal(p.status, 201, p.text)
      assert.equal(p.json.data.post.review.health_content, false)
    }
  })

  t('text an editor relays from an agent still needs a human review before publishing', async () => {
    const c = await call('POST', '/posts', { token: T().editor, body: variant('relayed', {}) })
    assert.equal(c.status, 201, c.text)
    assert.equal(c.json.data.post.agent_involved, true)
    assert.equal(c.json.data.post.review.required, true)
    expectError(await call('POST', `/posts/${vid('relayed')}/publish`, { token: T().publisher, body: { revision: 1 } }), 'review_required')
  })

  t('publishing checks that site images exist; human-written posts need no extra review', async () => {
    const src = `${site.media.site_paths[0]}conformance-missing-${run}.jpg`
    const c = await call('POST', '/posts', { token: T().editor, body: human('missing-media', { hero: { image: { src, alt: 'Missing' } } }) })
    assert.equal(c.status, 201, c.text)
    assert.equal(c.json.data.post.review.required, false)
    const p = await call('POST', `/posts/${vid('missing-media')}/publish`, { token: T().publisher, body: { revision: 1 } })
    expectError(p, 'media_missing')
    assert.deepEqual(p.json.error.missing, [src])
  })

  t('changing a published slug redirects the old URL', async () => {
    const id = vid('rename')
    assert.equal((await call('POST', '/posts', { token: T().editor, body: human('rename', {}) })).status, 201)
    assert.equal((await call('POST', `/posts/${id}/publish`, { token: T().publisher, body: { revision: 1 } })).status, 200)
    const renamed = `conformance-${run}-renamed`
    assert.equal((await call('PUT', `/posts/${id}`, { token: T().editor, body: { ...human('rename', {}), slug: renamed, base_revision: 1 } })).status, 200)
    assert.equal((await call('POST', `/posts/${id}/publish`, { token: T().publisher, body: { revision: 2 } })).status, 200)
    const viaApi = await call('GET', `/public/posts/conformance-${run}-rename`)
    expectError(viaApi, 'moved')
    assert.equal(viaApi.json.error.slug, renamed)
    assert.equal(viaApi.headers.get('location'), server().base + articlePath(renamed))
    if (pages) {
      const old = await req('GET', articlePath(`conformance-${run}-rename`))
      assert.equal(old.status, 301)
      assert.equal(old.headers.get('location'), articlePath(renamed))
    }
  })

  t('malformed requests get the contract\'s error codes', async () => {
    expectError(await call('POST', '/posts', { token: T().agent, raw: '{"not json' }), 'invalid_json')
    expectError(await call('POST', '/posts', { token: T().agent, raw: 'x'.repeat(contract.limits.max_body_bytes + 1) }), 'payload_too_large')
    expectError(await call('GET', '/posts/conformance%3Adoes-not-exist', { token: T().agent }), 'not_found')
    expectError(await call('DELETE', `/posts/${SID}`, { token: T().publisher }), 'method_not_allowed')
  })
}
