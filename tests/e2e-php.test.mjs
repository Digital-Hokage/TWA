// End-to-end in a real browser against the real PHP backend (not the mock):
// agents submit the three labelled demo drafts → private preview → an editor approves in
// /journal-desk/ → a publisher publishes there → readers load the server-rendered articles →
// unpublish → 410. Then the Donate page: the confirmed amount's QR decodes to the intent the
// PHP API stored, the Android button carries the same link, and a (mock) statement import
// verifies it. Throwaway database and mock credentials only.
//
//   npm run build && PHP_BIN=/path/to/php npm run test:e2e
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { startPhpServer, phpSkipReason, VPA } from './php-server.mjs'
import { decodeQrPng, parseUpi } from './helpers.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SHOTS = join(ROOT, 'test-results/e2e')
const PORT = Number(process.env.TWA_E2E_PORT || 8095)
const BROWSER = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean).find((p) => existsSync(p))
const SKIP = phpSkipReason() || (!BROWSER && 'No Chromium browser found; set BROWSER_PATH')
const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

const example = (n) => JSON.parse(readFileSync(join(ROOT, `public/api/schema/examples/${n}.json`), 'utf8'))
const STORY = example('demo-story')
const GUIDE = example('demo-guide')
const EVENT = example('demo-event')
const POSTS = [STORY, GUIDE, EVENT]

let php
let browser
let base

before(async () => {
  if (SKIP) return
  mkdirSync(SHOTS, { recursive: true })
  php = await startPhpServer({ port: PORT })
  base = php.base
  browser = await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ['--no-first-run', '--disable-extensions'] })
})
after(async () => {
  await browser?.close()
  php?.close()
})

async function api(method, path, token, body) {
  const res = await fetch(base + '/api/v1' + path, {
    method,
    headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json() }
}

async function open(path, { viewport = DESKTOP, ua } = {}) {
  const ctx = await browser.createBrowserContext()
  const page = await ctx.newPage()
  if (ua) await page.setUserAgent(ua)
  await page.setViewport(viewport)
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text()) })
  page.on('dialog', (d) => d.accept())
  await page.setRequestInterception(true)
  page.on('request', (r) => (r.url().startsWith(base) || r.url().startsWith('data:') ? r.continue() : r.abort()))
  const res = await page.goto(base + path, { waitUntil: 'networkidle0' })
  return { page, res, errors, close: () => ctx.close() }
}
const text = (page, sel) => page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim())
const noErrors = (errors) => assert.deepEqual(errors, [], 'no console or page errors')
const waitText = (page, re, timeout = 8000) => page.waitForFunction((src) => new RegExp(src).test(document.body.textContent), { timeout }, re.source)

async function signIn(path, token) {
  const s = await open(path)
  // TWA has staff accounts, so the email form comes first; connector tokens are one click away.
  await s.page.waitForSelector('#desk-signin-form, #desk-token-form')
  if (await s.page.$('#desk-signin-form')) {
    const link = await s.page.waitForFunction(() => [...document.querySelectorAll('#desk-signin-form button')].find((b) => b.textContent.includes('connector token')))
    await link.asElement().click()
  }
  await s.page.waitForSelector('#desk-token')
  await s.page.type('#desk-token', token)
  await Promise.all([s.page.waitForSelector('ul.jr-desk-list'), s.page.click('#desk-token-form button[type="submit"]')])
  return s
}
async function selectPost(page, title) {
  // The list renders before the articles arrive.
  await page.waitForFunction((t) => [...document.querySelectorAll('ul.jr-desk-list button')].some((b) => b.textContent.includes(t)), { timeout: 8000 }, title).catch(() => null)
  const buttons = await page.$$('ul.jr-desk-list button')
  for (const b of buttons) {
    if ((await b.evaluate((x) => x.textContent)).includes(title)) {
      await b.click()
      try {
        await page.waitForFunction((t) => document.querySelector('.jr-desk-detail h2')?.textContent === t, {}, title)
      } catch (e) {
        await page.screenshot({ path: join(SHOTS, 'select-post-timeout.png'), fullPage: true })
        const state = await page.evaluate(() => ({ h2: document.querySelector('.jr-desk-detail h2')?.textContent ?? null, detail: document.querySelector('.jr-desk-detail')?.textContent?.slice(0, 300), current: [...document.querySelectorAll('ul.jr-desk-list button')].map((x) => x.getAttribute('aria-current')) }))
        throw new Error(`desk did not open "${title}": ${JSON.stringify(state)} (${e.message})`)
      }
      return
    }
  }
  throw new Error(`desk has no post titled ${title}`)
}
/** Replace a field's value the way a person would (select all, type). */
async function fill(page, sel, value) {
  await page.focus(sel)
  await page.$eval(sel, (el) => el.select())
  await page.keyboard.press('Backspace')
  await page.type(sel, value)
  assert.equal(await page.$eval(sel, (el) => el.value), value)
}
async function clickButton(page, label) {
  const handle = await page.waitForFunction((l) => [...document.querySelectorAll('.jr-desk-detail button')].find((b) => b.textContent.trim() === l && !b.disabled), {}, label)
  await handle.asElement().click()
}

const t = (name, fn) => test(name, { skip: SKIP }, fn)

t('agents submit the three labelled demo drafts; nothing is public yet', async () => {
  const tokens = [php.tokens.agent, php.tokens.agent, php.tokens.agent2]
  for (const [i, post] of POSTS.entries()) {
    const r = await api('POST', '/posts', tokens[i], post)
    assert.equal(r.status, 201, JSON.stringify(r.json))
    assert.match(post.title, /^\[DEMO\]/)
  }
  const { page, errors, close } = await open('/blog/')
  await waitText(page, /The first stories are on their way/)
  noErrors(errors)
  await close()
  for (const post of POSTS) assert.equal((await fetch(`${base}/blog/${post.slug}/`)).status, 404)
})

t('private preview renders the draft in the real article shell, marked noindex', async () => {
  const p = await api('POST', `/posts/${encodeURIComponent(GUIDE.external_post_id)}/preview`, php.tokens.agent, {})
  const { page, res, errors, close } = await open(p.json.data.url.replace(base, ''), { viewport: PHONE })
  assert.equal(res.status(), 200)
  assert.match(res.headers()['x-robots-tag'], /noindex/)
  await page.waitForSelector('.jr-layout-guide .jr-preview-banner')
  assert.equal(await text(page, '.jr-title'), GUIDE.title)
  assert.equal(await page.$eval('meta[name="robots"]', (m) => m.content), 'noindex, nofollow, noarchive')
  assert.equal(await page.$$eval('head title', (n) => n.length), 1)
  await page.screenshot({ path: join(SHOTS, 'preview-guide-phone.png') })
  noErrors(errors)
  await close()
})

t('editor reviews in /journal-desk/ but cannot publish; publisher publishes there', async () => {
  const ed = await signIn('/journal-desk/', php.tokens.editor)
  assert.match(await text(ed.page, '.jr-desk'), /Signed in as editor:test-editor \(editor\)/)
  for (const post of POSTS) {
    await selectPost(ed.page, post.title)
    assert.match(await text(ed.page, '.jr-desk-detail'), /Publishing needs the separate publisher token/)
    await fill(ed.page, '#rv-name', 'Demo Reviewer')
    await fill(ed.page, '#rv-cred', 'Placeholder reviewer (demo)')
    await clickButton(ed.page, 'Approve revision 1')
    await waitText(ed.page, /Revision 1 approved\./)
  }
  await ed.page.screenshot({ path: join(SHOTS, 'desk-editor.png'), fullPage: true })
  noErrors(ed.errors)
  await ed.close()

  const pub = await signIn('/journal-desk/', php.tokens.publisher)
  for (const post of POSTS) {
    await selectPost(pub.page, post.title)
    await clickButton(pub.page, 'Publish revision 1')
    await waitText(pub.page, /Revision 1 is live\./)
  }
  await pub.page.screenshot({ path: join(SHOTS, 'desk-publisher.png'), fullPage: true })
  noErrors(pub.errors)
  await pub.close()

  for (const post of POSTS) {
    const s = await api('GET', `/posts/${encodeURIComponent(post.external_post_id)}`, php.tokens.agent)
    assert.equal(s.json.data.status, 'published')
    assert.equal(s.json.data.review.latest_revision_decision.reviewer_name, 'Demo Reviewer')
  }
})

t('readers get server-rendered articles (metadata, one title, canonical) that hydrate without errors', async () => {
  for (const [post, viewport] of [[STORY, PHONE], [GUIDE, DESKTOP], [EVENT, PHONE]]) {
    const { page, res, errors, close } = await open(`/blog/${post.slug}/`, { viewport })
    assert.equal(res.status(), 200)
    await page.waitForSelector(`.jr-layout-${post.layout}`)
    assert.equal(await text(page, '.jr-title'), post.title)
    assert.equal(await page.$$eval('head title', (n) => n.length), 1)
    assert.equal(await page.$eval('link[rel="canonical"]', (l) => l.href), `${base}/blog/${post.slug}/`)
    assert.equal(await page.$eval('meta[property="og:title"]', (m) => m.content), post.title)
    assert.match(await page.$eval('meta[name="robots"]', (m) => m.content), /^index, follow/)
    assert.match(await text(page, '.jr-reviewed'), /reviewed by Demo Reviewer/i)
    for (const img of await page.$$('.jr img')) {
      await img.scrollIntoView()
      await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, { timeout: 10000 }, img)
    }
    await page.screenshot({ path: join(SHOTS, `article-${post.layout}.png`), fullPage: true })
    noErrors(errors)
    await close()
  }
  const { page, errors, close } = await open('/blog/')
  await page.waitForSelector('.jr-featured .jr-card')
  assert.equal(await page.$$eval('.jr-card', (c) => c.length), 3)
  noErrors(errors)
  await close()
  const sm = await (await fetch(`${base}/blog/sitemap.xml`)).text()
  for (const post of POSTS) assert.match(sm, new RegExp(`/blog/${post.slug}/`))
})

t('publisher unpublishes from the desk: the article returns 410 and leaves the Journal', async () => {
  const pub = await signIn('/journal-desk/', php.tokens.publisher)
  await selectPost(pub.page, EVENT.title)
  await pub.page.type('input[aria-label="Reason for unpublishing"]', 'Demo cleanup')
  await clickButton(pub.page, 'Unpublish')
  await waitText(pub.page, /Article unpublished\./)
  await pub.close()
  const { page, res, errors, close } = await open(`/blog/${EVENT.slug}/`)
  assert.equal(res.status(), 410)
  await page.waitForSelector('.jr-message')
  noErrors(errors)
  await close()
  const list = await api('GET', '/public/posts')
  assert.deepEqual(list.json.data.posts.map((p) => p.slug).sort(), [STORY.slug, GUIDE.slug].sort())
})

t('Donate page on the PHP API: QR and Android button carry the stored intent; statement import verifies it', async () => {
  const { page, errors, close } = await open('/donate/')
  await page.waitForSelector('[data-testid="upi-confirm"]')
  for (const b of await page.$$('fieldset button[aria-pressed]')) {
    if ((await b.evaluate((x) => x.textContent)).includes('₹8,500')) { await b.click(); break }
  }
  await page.click('[data-testid="upi-confirm"]')
  await page.waitForSelector('[data-testid="upi-qr"]')
  const el = await page.$('[data-testid="upi-qr"]')
  await el.scrollIntoView()
  const decoded = decodeQrPng(Buffer.from(await el.screenshot({ type: 'png' })))
  const p = parseUpi(decoded)
  assert.equal(p.pa, VPA)
  assert.equal(p.am, '8500.00')
  const stored = (await api('GET', '/donations/admin/intents', php.tokens.staff)).json.data.intents.find((i) => i.reference === p.tr)
  assert.ok(stored, 'the QR reference matches an intent stored by the server')
  assert.equal(stored.upi_uri, decoded, 'decoded QR equals the server-built link')
  assert.equal(stored.amount_paise, 850000)
  assert.equal(stored.verification, 'unverified')
  noErrors(errors)
  await close()

  const phone = await open('/donate/', { viewport: PHONE, ua: ANDROID })
  await phone.page.waitForSelector('[data-testid="upi-confirm"]')
  await phone.page.click('[data-testid="upi-confirm"]')
  const href = await phone.page.waitForSelector('[data-testid="upi-app-button"]').then((a) => a.evaluate((x) => x.getAttribute('href')))
  const mobileIntent = (await api('GET', '/donations/admin/intents', php.tokens.staff)).json.data.intents.find((i) => i.reference === parseUpi(href).tr)
  assert.equal(mobileIntent?.upi_uri, href, 'app button link equals the stored intent link')
  assert.equal(parseUpi(href).pa, VPA)
  noErrors(phone.errors)
  await phone.close()

  const rec = await api('POST', '/payments/reconcile', php.tokens.staff, { statement_ref: 'E2E mock statement', entries: [{ utr: '512345678901', amount_paise: 850000, remark: `UPI/${p.tr}/TWA donation` }] })
  assert.equal(rec.json.data.results[0].outcome, 'verified')
  const after = (await api('GET', '/donations/admin/intents?status=verified', php.tokens.staff)).json.data.intents.find((i) => i.reference === p.tr)
  assert.match(after.receipt.receipt_no, /^TWA\/UPI\/\d{4}-\d{2}\/\d{6}$/)
})

/* ── Blog Admin: staff sign-in and a conflicting save from the BillBase portal ── */

/** The input a visible label points at (ids come from React's useId). */
async function byLabel(page, text, scope = 'body') {
  const id = await page.waitForFunction((t, s) => [...document.querySelectorAll(`${s} label`)].find((l) => l.textContent.replace(/\*/g, '').trim().startsWith(t))?.htmlFor, {}, text, scope)
  return `[id="${await id.jsonValue()}"]`
}
async function pressButton(page, label, scope = 'body') {
  const h = await page.waitForFunction((l, s) => [...document.querySelectorAll(`${s} button`)].find((b) => b.textContent.trim() === l && !b.disabled), {}, label, scope)
  await h.asElement().click()
}

t('staff editor: email sign-in with forced password change; a newer portal save is caught, not overwritten', async () => {
  const otp = php.addStaff('desk-editor@example.test', 'Dev Editor', 'editor')
  const story = { ...STORY, external_post_id: 'billbase:e2e-conflict', slug: 'e2e-conflict-check', title: '[E2E] Conflict check' }
  delete story.submitted_by
  assert.equal((await api('POST', '/posts', php.tokens.portal, story)).status, 201)

  const { page, errors, close } = await open('/journal-desk/')
  await page.waitForSelector('#desk-signin-form')
  await page.type(await byLabel(page, 'Email'), 'desk-editor@example.test')
  await page.type(await byLabel(page, 'Password'), otp)
  await pressButton(page, 'Sign in')
  await waitText(page, /Choose your own password/)
  await page.type(await byLabel(page, 'New password'), 'harbour pepper candle 5')
  await page.type(await byLabel(page, 'Repeat new password'), 'harbour pepper candle 5')
  await pressButton(page, 'Set password')
  await page.waitForFunction(() => document.querySelector('.jr-desk h1')?.textContent === 'Blog Admin')
  assert.match(await page.$eval('.jr-desk-head', (e) => e.textContent), /Signed in as Dev Editor \(editor\)/)
  const nav = await page.$$eval('.jr-desk-nav-item', (b) => b.map((x) => x.textContent))
  assert.deepEqual(nav, ['Articles', 'Media', 'Activity'], 'editors see no Team or Connections')

  await selectPost(page, story.title)
  await pressButton(page, 'Edit content', '.jr-desk-detail')
  const dek = await byLabel(page, 'Standfirst', '.jr-editor')
  await fill(page, dek, 'Edited in the desk while BillBase also saved.')
  // Meanwhile the portal saves revision 2.
  assert.equal((await api('PUT', `/posts/${story.external_post_id}`, php.tokens.portal, { ...story, dek: 'Saved from BillBase first.', base_revision: 1 })).json.data.revision, 2)
  await pressButton(page, 'Save new revision', '.jr-editor')
  await waitText(page, /Someone saved a newer version first\. Revision 2 by BillBase Blog Portal \(test\)/)
  assert.equal(await page.$eval(dek, (e) => e.value), 'Edited in the desk while BillBase also saved.', 'unsaved edits are kept')
  await page.screenshot({ path: join(SHOTS, 'desk-stale-edit.png'), fullPage: false })
  await pressButton(page, 'Save my version as the newest', '.jr-editor')
  await waitText(page, /Saved as revision 3/)
  const s = (await api('GET', `/posts/${story.external_post_id}`, php.tokens.publisher)).json.data
  assert.deepEqual(s.revisions.map((r) => r.actor_name), ['BillBase Blog Portal (test)', 'BillBase Blog Portal (test)', 'Dev Editor'])
  assert.equal(s.status, 'draft')
  noErrors(errors)
  await close()
})
