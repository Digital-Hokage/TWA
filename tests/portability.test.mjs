// Portability: the journal module runs a second, unrelated site without any change to the core.
//
// The sample site (examples/sample-site: "Workshop Notes" for a fictional makerspace) has its own
// branding, topics, sensitive topic, languages, paths, API base, token header, storage (a JSON file
// instead of TWA's SQLite) and credentials. This suite checks that:
//   • both sites deploy byte-identical kit files, and the kit mentions neither site;
//   • each site's bound schema accepts its own drafts and rejects the other site's;
//   • the sample connector passes the same conformance suite as TWA's (journal-kit/conformance);
//   • the sample's pages render the sample's branding and categories, not TWA's, in a real browser.
//
//   npm run build && npm run build:sample && PHP_BIN=/path/to/php npm run test:portability
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import puppeteer from 'puppeteer-core'
import { registerConformance } from 'journal-kit/conformance'
import { bindSchema, siteSchema, KIT_ROOT } from 'journal-kit/tools/kit.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SAMPLE = join(ROOT, 'examples/sample-site')
const SAMPLE_OUT = join(SAMPLE, 'web/out')
const TWA_OUT = join(ROOT, 'out')
const SHOTS = join(ROOT, 'test-results/portability')
const PHP = process.env.PHP_BIN || 'php'
const json = (p) => JSON.parse(readFileSync(p, 'utf8'))

const SAMPLE_SITE = json(join(SAMPLE, 'site.json'))
const TWA_SITE = json(join(ROOT, 'integrations/twa-journal/site.json'))
const S = Object.fromEntries(['story', 'guide', 'event'].map((n) => [n, json(join(SAMPLE, `content/${n}.json`))]))
const TWA_STORY = json(join(ROOT, 'public/api/schema/examples/demo-story.json'))

const BROWSER = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean).find((p) => existsSync(p))

function phpSkip() {
  const r = spawnSync(PHP, ['-r', 'echo PHP_VERSION_ID >= 80000 ? "ok" : "old";'], { encoding: 'utf8' })
  if (r.status !== 0) return `PHP not available (${PHP}); set PHP_BIN`
  if (r.stdout.trim() !== 'ok') return 'PHP 8.0+ is required'
  if (!existsSync(join(SAMPLE_OUT, 'connector/index.php'))) return 'run `npm run build:sample` first'
  return false
}
const SKIP = phpSkip()
const BUILT = existsSync(join(TWA_OUT, 'api/vendor/journal-kit')) && existsSync(join(SAMPLE_OUT, 'connector/vendor/journal-kit'))

/* ───────────── The sample connector on PHP's built-in server (throwaway data + mock tokens) ───────────── */

const sha = (t) => createHash('sha256').update(t).digest('hex')
const mint = (role) => `kvm_${role}_${randomBytes(24).toString('base64url')}`

async function startSample(port) {
  const base = `http://127.0.0.1:${port}`
  const tokens = { agent: mint('agent'), agent2: mint('agent'), editor: mint('editor'), publisher: mint('publisher') }
  const priv = mkdtempSync(join(tmpdir(), 'sample-private-'))
  writeFileSync(join(priv, 'journal.json'), JSON.stringify({
    base_url: base,
    require_https: false,
    data_file: join(priv, 'journal-data.json').replace(/\\/g, '/'),
    tokens: [
      { actor: 'agent:sample-bot', role: 'agent', sha256: sha(tokens.agent) },
      { actor: 'agent:other-bot', role: 'agent', sha256: sha(tokens.agent2) },
      { actor: 'editor:steward', role: 'editor', sha256: sha(tokens.editor) },
      { actor: 'publisher:coordinator', role: 'publisher', sha256: sha(tokens.publisher) },
    ],
    preview_secret: randomBytes(32).toString('hex'),
    media_hosts: ['media.example.net'],
  }, null, 2))
  const proc = spawn(PHP, ['-S', `127.0.0.1:${port}`, '-t', SAMPLE_OUT, join(SAMPLE, 'server/router.php')], {
    env: { ...process.env, SAMPLE_PRIVATE_DIR: priv },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  proc.stderr.on('data', (d) => { if (process.env.TWA_TEST_DEBUG) process.stderr.write(d) })
  const close = () => { proc.kill(); rmSync(priv, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/connector/v1/public/posts`)).ok) return { base, tokens, close } } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100))
  }
  close()
  throw new Error('sample PHP server did not start')
}

let conf
let live
let browser
before(async () => {
  if (SKIP) return
  conf = await startSample(Number(process.env.SAMPLE_CONF_PORT || 8096))
  live = await startSample(Number(process.env.SAMPLE_LIVE_PORT || 8097))
})
after(async () => {
  await browser?.close()
  conf?.close()
  live?.close()
})

/* ───────────── 1. Same core, no site-specific code in it ───────────── */

function tree(dir) {
  const out = {}
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) walk(p)
      else out[relative(dir, p).replace(/\\/g, '/')] = sha(readFileSync(p))
    }
  }
  walk(dir)
  return out
}

test('both sites deploy byte-identical journal-kit core files', { skip: !BUILT && 'run `npm run build` and `npm run build:sample` first' }, () => {
  for (const part of ['php', 'contract']) {
    const source = tree(join(KIT_ROOT, part))
    assert.ok(Object.keys(source).length > 5)
    assert.deepEqual(tree(join(TWA_OUT, 'api/vendor/journal-kit', part)), source, `TWA ${part}/ matches the package`)
    assert.deepEqual(tree(join(SAMPLE_OUT, 'connector/vendor/journal-kit', part)), source, `sample ${part}/ matches the package`)
  }
})

test('the core names neither site: branding, topics and credentials live in the integrations', () => {
  const words = /\btwa\b|twa[-_]|thalass|chennai|donat|\bupi\b|razorpay|kestrel|makerspace|workshop notes|makers\.example/i
  const hits = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      if (name === 'node_modules') continue
      const p = join(d, name)
      if (statSync(p).isDirectory()) walk(p)
      else readFileSync(p, 'utf8').split('\n').forEach((line, i) => { if (words.test(line)) hits.push(`${relative(KIT_ROOT, p)}:${i + 1}: ${line.trim().slice(0, 100)}`) })
    }
  }
  walk(KIT_ROOT)
  assert.deepEqual(hits, [])
})

/* ───────────── 2. Two configurations, two bound schemas ───────────── */

test('both site configurations are valid and genuinely different', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false })
  addFormats(ajv)
  const validate = ajv.compile(siteSchema)
  for (const s of [TWA_SITE, SAMPLE_SITE]) assert.ok(validate(s), JSON.stringify(validate.errors))
  assert.notEqual(SAMPLE_SITE.site_id, TWA_SITE.site_id)
  assert.notEqual(SAMPLE_SITE.paths.journal, TWA_SITE.paths.journal)
  assert.notEqual(SAMPLE_SITE.paths.api, TWA_SITE.paths.api)
  assert.notEqual(SAMPLE_SITE.seo.title_suffix, TWA_SITE.seo.title_suffix)
  const ids = (s) => s.topics.map((x) => x.id)
  assert.deepEqual(ids(SAMPLE_SITE).filter((x) => ids(TWA_SITE).includes(x)), [], 'no shared categories')
  assert.notDeepEqual(SAMPLE_SITE.languages.map((l) => l.code), TWA_SITE.languages.map((l) => l.code))
})

test('each site\'s bound schema accepts its own drafts and rejects the other site\'s', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false })
  addFormats(ajv)
  const sample = ajv.compile(bindSchema(SAMPLE_SITE))
  const twa = ajv.compile(bindSchema(TWA_SITE))
  for (const d of Object.values(S)) {
    assert.ok(sample(d), JSON.stringify(sample.errors))
    assert.equal(twa(d), false, `${d.slug} is not a TWA draft`)
  }
  assert.ok(twa(TWA_STORY), JSON.stringify(twa.errors))
  assert.equal(sample(TWA_STORY), false)
  assert.equal(sample({ ...S.story, topics: ['screening'] }), false, 'TWA categories are unknown to the sample site')
  assert.equal(sample({ ...S.story, hero: { image: { src: '/images/story/vhs-blood-bank.jpg', alt: 'x' } } }), false, 'TWA media folders are not the sample\'s')
  assert.equal(sample({ ...S.story, language: 'ta' }), false)
  assert.ok(sample({ ...S.story, language: 'cy' }), 'the sample\'s own second language')
})

/* ───────────── 3. The sample connector passes the conformance suite ───────────── */

registerConformance({
  site: SAMPLE_SITE,
  server: () => conf,
  examples: S,
  approvedHost: 'media.example.net',
  pages: true,
  skip: SKIP,
  test,
  label: 'sample',
})

test('the sample connector enforces its own scope, header and categories', { skip: SKIP }, async () => {
  const call = (method, path, { token, header, body } = {}) => fetch(conf.base + '/connector/v1' + path, {
    method,
    headers: { Accept: 'application/json', ...(token ? { [header ?? 'Authorization']: header ? token : `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }))
  const caps = await call('GET', '/capabilities', { token: conf.tokens.agent, header: SAMPLE_SITE.token_header })
  assert.equal(caps.status, 200, 'the site\'s own token header works')
  assert.deepEqual(caps.json.data.health_topics, ['safety'])
  assert.equal(caps.json.data.journal_url, `${conf.base}/notes/`)
  assert.deepEqual(caps.json.data.layouts.map((l) => l.label), ['Member story', 'How-to guide', 'Event write-up'])
  assert.deepEqual(caps.json.data.media.site_paths, SAMPLE_SITE.media.site_paths)
  const twaDraft = await call('POST', '/posts', { token: conf.tokens.agent, body: TWA_STORY })
  assert.equal(twaDraft.status, 403)
  assert.equal(twaDraft.json.error.code, 'site_mismatch')
  const twaTopic = await call('POST', '/posts', { token: conf.tokens.agent, body: { ...S.story, external_post_id: 'sample:twa-topic', slug: 'sample-twa-topic', topics: ['screening'] } })
  assert.equal(twaTopic.status, 422)
  assert.ok(twaTopic.json.error.fields.some((f) => f.path.startsWith('$.topics')))
  assert.equal((await fetch(conf.base + '/connector/vendor/journal-kit/contract/contract.json')).status, 403)
  assert.equal((await fetch(conf.base + '/connector/lib/site.json')).status, 403)
  const schema = await (await fetch(conf.base + '/connector/schema/journal-post.schema.json')).json()
  assert.equal(schema.properties.site_id.const, 'kestrel-makers')
})

/* ───────────── 4. The sample's pages, in a real browser ───────────── */

const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const BSKIP = SKIP || (!BROWSER && 'No Chromium browser found; set BROWSER_PATH')

async function api(method, path, token, body) {
  const r = await fetch(live.base + '/connector/v1' + path, {
    method,
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, json: await r.json() }
}
async function open(path, viewport = DESKTOP) {
  const ctx = await browser.createBrowserContext()
  const page = await ctx.newPage()
  await page.setViewport(viewport)
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text()) })
  page.on('dialog', (d) => d.accept())
  const res = await page.goto(live.base + path, { waitUntil: 'networkidle0' })
  return { page, res, errors, close: () => ctx.close() }
}
const bodyText = (page) => page.evaluate(() => document.body.innerText)
const TWA_WORDS = /TWA|Thalass|Chennai|Donate|transfusion/i

test('sample pages show the sample\'s branding and categories, never TWA\'s', { skip: BSKIP }, async () => {
  mkdirSync(SHOTS, { recursive: true })
  browser = await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ['--no-first-run', '--disable-extensions'] })
  for (const d of [S.story, S.guide, S.event]) {
    const c = await api('POST', '/posts', live.tokens.agent, d)
    assert.equal(c.status, 201, JSON.stringify(c.json))
    const r = await api('POST', `/posts/${encodeURIComponent(d.external_post_id)}/review`, live.tokens.editor, { revision: 1, decision: 'approved', reviewer: { name: 'Sample Steward', credentials: 'Workshop steward' } })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    const p = await api('POST', `/posts/${encodeURIComponent(d.external_post_id)}/publish`, live.tokens.publisher, { revision: 1 })
    assert.equal(p.status, 200, JSON.stringify(p.json))
  }

  // Landing: sample copy, sample topics as filters, sample brand colour.
  for (const [vp, name] of [[PHONE, 'phone'], [DESKTOP, 'desktop']]) {
    const { page, errors, close } = await open('/notes/', vp)
    await page.waitForSelector('.jr-card')
    assert.equal(await page.$eval('.jr-landing h1', (e) => e.textContent), SAMPLE_SITE.copy.landing_title)
    assert.equal(await page.$eval('.jr-landing .jr-eyebrow', (e) => e.textContent), 'Workshop Notes')
    const filters = await page.$$eval('.jr-filter button', (bs) => bs.map((b) => b.textContent.trim()))
    assert.equal(filters[0], SAMPLE_SITE.copy.filter_all)
    const labels = SAMPLE_SITE.topics.map((x) => x.label)
    for (const f of filters.slice(1)) assert.ok(labels.includes(f), `${f} is a sample category`)
    assert.ok(filters.includes('Machine safety'))
    const kickers = await page.$$eval('.jr-card-kicker', (ks) => ks.map((k) => k.textContent))
    assert.ok(kickers.some((k) => /How-to guide · Machine safety/.test(k)), kickers.join(' | '))
    const metas = await page.$$eval('.jr-card-meta', (ms) => ms.map((m) => m.textContent))
    assert.ok(metas.some((m) => /Steward checked/.test(m)), metas.join(' | '))
    const cta = await page.$eval('.jr-landing-cta .jr-btn--primary', (a) => ({ text: a.textContent.trim(), href: a.getAttribute('href'), bg: getComputedStyle(a).backgroundColor }))
    assert.deepEqual(cta, { text: 'Plan a visit', href: '/visit/', bg: 'rgb(154, 52, 18)' })
    assert.doesNotMatch(await bodyText(page), TWA_WORDS)
    await page.screenshot({ path: join(SHOTS, `notes-landing-${name}.png`), fullPage: true })
    assert.deepEqual(errors, [])
    await close()
  }

  // Guide: server-rendered with the sample's title suffix, data element, disclaimer and labels.
  {
    const { page, res, errors, close } = await open(`/notes/${S.guide.slug}/`, PHONE)
    assert.equal(res.status(), 200)
    assert.equal(await page.title(), `${S.guide.title}${SAMPLE_SITE.seo.title_suffix}`)
    assert.ok(await page.$(`script#${SAMPLE_SITE.data_element_id}`))
    assert.equal(await page.$eval('link[rel="canonical"]', (l) => l.href), `${live.base}/notes/${S.guide.slug}/`)
    assert.equal(await page.$eval('meta[property="og:site_name"]', (m) => m.content), 'Kestrel Valley Makerspace')
    assert.equal(await page.$eval('meta[property="og:locale"]', (m) => m.content), 'en_GB')
    await page.waitForSelector('.jr-layout-guide')
    const text = await bodyText(page)
    assert.match(text, /Always follow the induction/)
    assert.match(text, /Safety-checked by/)
    assert.match(text, /Plan a visit/)
    assert.doesNotMatch(text, TWA_WORDS)
    await page.screenshot({ path: join(SHOTS, 'notes-guide-phone.png'), fullPage: true })
    assert.deepEqual(errors, [])
    await close()
  }

  // Event write-up with its gallery from the sample's own media folder.
  {
    const { page, res, errors, close } = await open(`/notes/${S.event.slug}/`)
    assert.equal(res.status(), 200)
    await page.waitForSelector('.jr-layout-event .jr-gallery-grid img')
    assert.match(await page.$eval('.jr-gallery-grid img', (i) => i.getAttribute('src')), /^\/assets\/notes\//)
    assert.ok(await page.$eval('.jr-gallery-grid img', (i) => i.complete && i.naturalWidth > 0), 'sample image loads')
    await page.screenshot({ path: join(SHOTS, 'notes-event-desktop.png'), fullPage: true })
    assert.deepEqual(errors, [])
    await close()
  }

  // Desk: the sample's name, layout labels and API base; token kept under the sample's storage key.
  {
    const { page, errors, close } = await open('/notes-desk/')
    assert.equal(await page.$eval('.jr-desk h1', (e) => e.textContent), 'Workshop Notes desk')
    await page.waitForSelector('#desk-token') // no staff accounts in the sample: token form only
    await page.type('#desk-token', live.tokens.editor)
    await Promise.all([page.waitForSelector('ul.jr-desk-list button'), page.click('form button[type="submit"]')])
    const meta = await page.$$eval('.jr-desk-meta', (ms) => ms.map((m) => m.textContent).join(' '))
    assert.match(meta, /How-to guide/)
    assert.match(meta, /Member story/)
    assert.ok(await page.evaluate(() => sessionStorage.getItem('kestrel-notes-desk-token') !== null))
    assert.match(await bodyText(page), /Signed in as editor:steward/)

    // Regression: a slow refresh after an action must not replace the article the editor opened since.
    const pick = async (title) => {
      const b = await page.waitForFunction((t) => [...document.querySelectorAll('ul.jr-desk-list button')].find((x) => x.textContent.includes(t)), {}, title)
      await b.asElement().click()
    }
    const h2 = () => page.$eval('.jr-desk-detail h2', (e) => e.textContent).catch(() => null)
    await pick(S.guide.title)
    await page.waitForFunction((t) => document.querySelector('.jr-desk-detail h2')?.textContent === t, {}, S.guide.title)
    await page.setRequestInterception(true)
    const slow = `/posts/${encodeURIComponent(S.guide.external_post_id)}?include=content`
    page.on('request', (r) => (r.url().includes(slow) ? setTimeout(() => r.continue(), 1500) : r.continue()))
    await page.type('#rv-name', 'Sample Steward')
    const approve = await page.waitForFunction(() => [...document.querySelectorAll('.jr-desk-detail button')].find((b) => /^Approve revision/.test(b.textContent.trim()) && !b.disabled))
    await approve.asElement().click()
    await page.waitForFunction(() => /approved\./.test(document.body.textContent))
    await pick(S.story.title)
    await new Promise((r) => setTimeout(r, 2500))
    assert.equal(await h2(), S.story.title, 'the late refresh of the guide did not replace the story the editor opened')
    assert.equal(await page.$eval('ul.jr-desk-list button[aria-current="true"]', (b) => b.textContent.includes('Restoring')), true)

    await page.screenshot({ path: join(SHOTS, 'notes-desk-desktop.png'), fullPage: true })
    assert.deepEqual(errors, [])
    await close()
  }
})
