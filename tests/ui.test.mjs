// Browser tests for the Journal and the UPI donation flow, on desktop and phone viewports.
//
//   npm run build && npm run test:ui
//
// Uses puppeteer-core with a locally installed Chromium browser (Edge by default on Windows;
// set BROWSER_PATH to use Chrome/Chromium elsewhere) against tests/mock-server.mjs, which
// renders articles exactly as public/api/page.php does and mocks the donation API.
// External requests (analytics, fonts CDNs) are blocked so the run is hermetic.
// Screenshots are written to test-results/ui/ for visual review.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { startMockServer, VPA } from './mock-server.mjs'
import { decodeQrPng, parseUpi } from './helpers.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SHOTS = join(ROOT, 'test-results/ui')
const CANDIDATES = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)
const BROWSER = CANDIDATES.find((p) => existsSync(p))
const SKIP = !BROWSER ? 'No Chromium browser found; set BROWSER_PATH' : !existsSync(join(ROOT, 'out/blog/__shell/index.html')) ? 'run `npm run build` first' : false

const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
}

let browser
let mock
let story, guide, event

before(async () => {
  if (SKIP) return
  mkdirSync(SHOTS, { recursive: true })
  mock = await startMockServer()
  ;[story, guide, event] = mock.posts()
  browser = await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ['--no-first-run', '--disable-extensions'] })
})
after(async () => {
  await browser?.close()
  await mock?.close()
})

/** A fresh page that records console errors and blocks anything off the mock host. */
async function open(path, { viewport = DESKTOP, ua, intercept } = {}) {
  const ctx = await browser.createBrowserContext()
  const page = await ctx.newPage()
  if (ua) await page.setUserAgent(ua)
  await page.setViewport(viewport)
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text())
  })
  await page.setRequestInterception(true)
  page.on('request', (r) => {
    if (intercept && intercept(r)) return // the test answered it
    return r.url().startsWith(mock.url) || r.url().startsWith('data:') ? r.continue() : r.abort()
  })
  const res = await page.goto(mock.url + path, { waitUntil: 'networkidle0' })
  return { page, res, errors, close: () => ctx.close() }
}
const shot = (page, name, opts = {}) => page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true, ...opts })
const text = (page, sel) => page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim())
/** Scroll through the article so lazy images load, then require every image to have decoded. */
async function assertImagesLoad(page) {
  const imgs = await page.$$('.jr img')
  for (const img of imgs) {
    await img.scrollIntoView()
    await page.waitForFunction((el) => el.complete, { timeout: 10000 }, img)
  }
  const broken = await page.$$eval('.jr img', (els) => els.filter((el) => !(el.complete && el.naturalWidth > 0)).map((el) => el.getAttribute('src')))
  assert.deepEqual(broken, [], 'every article image loads')
  await page.evaluate(() => window.scrollTo(0, 0))
}
const noHydrationErrors = (errors) => assert.deepEqual(errors.filter((e) => /hydrat|did not match|Minified React error|#418|#423|#425|pageerror/i.test(e)), [])

/** Screenshot the rendered QR element and decode it like a phone camera would. */
async function decodeRenderedQr(page) {
  const el = await page.$('[data-testid="upi-qr"]')
  await el.scrollIntoView()
  const png = await el.screenshot({ type: 'png' })
  return decodeQrPng(Buffer.from(png))
}

const t = (name, fn) => test(name, { skip: SKIP }, fn)

/* ───────────── Navigation ───────────── */

describe('navigation', () => {
  t('header: Journal link is current on Journal pages; labels never wrap; menu button below 1181px', async () => {
    for (const width of [1024, 1180, 1181, 1280, 1440]) {
      const { page, errors, close } = await open(`/blog/${story.slug}/`, { viewport: { width, height: 800 } })
      const desktop = width > 1180
      const navVisible = await page.$eval('nav[aria-label="Primary"]', (n) => getComputedStyle(n).display !== 'none')
      const toggleVisible = await page.$eval('button[aria-controls="mobile-nav"]', (b) => getComputedStyle(b).display !== 'none')
      assert.equal(navVisible, desktop, `desktop nav ${desktop ? 'shown' : 'hidden'} at ${width}px`)
      assert.equal(toggleVisible, !desktop, `menu button ${desktop ? 'hidden' : 'shown'} at ${width}px`)
      const link = await page.$('nav[aria-label="Primary"] a[href^="/blog"]')
      assert.equal(await link.evaluate((a) => a.textContent.trim()), 'Journal')
      assert.equal(await link.evaluate((a) => a.getAttribute('aria-current')), 'page')
      const layout = await page.evaluate(() => {
        const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size }
        const nav = document.querySelector('nav[aria-label="Primary"]')
        const logo = document.querySelector('header a[href="/"]')
        const header = document.querySelector('header').getBoundingClientRect()
        return {
          wrapped: [...nav.querySelectorAll('a')].filter((a) => getComputedStyle(nav).display !== 'none' && lines(a) > 1).map((a) => a.textContent.trim()),
          navRight: nav.getBoundingClientRect().right,
          logoTop: logo.getBoundingClientRect().top - header.top,
          logoBottom: header.bottom - logo.getBoundingClientRect().bottom,
          vw: window.innerWidth,
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
        }
      })
      assert.deepEqual(layout.wrapped, [], `no nav label wraps at ${width}px`)
      assert.ok(layout.navRight <= layout.vw, `nav inside the viewport at ${width}px`)
      assert.ok(layout.logoTop >= 0 && layout.logoBottom >= 0, `logo sits inside the header at ${width}px`)
      assert.ok(layout.overflowX <= 0, `no horizontal scroll at ${width}px`)
      await shot(page, `nav-${width}`, { fullPage: false, clip: { x: 0, y: 0, width, height: 120 } })
      noHydrationErrors(errors)
      await close()
    }
  })

  t('mobile menu opens by keyboard, lists Journal, and navigates to the Journal', async () => {
    const { page, close } = await open('/', { viewport: PHONE, ua: UA.android })
    const toggle = await page.$('button[aria-label="Open menu"]')
    assert.ok(toggle)
    await toggle.focus()
    await page.keyboard.press('Enter')
    await page.waitForSelector('nav[aria-label="Mobile"] a[href^="/blog"]', { visible: true })
    assert.equal(await page.$eval('button[aria-expanded]', (b) => b.getAttribute('aria-expanded')), 'true')
    await shot(page, 'nav-mobile-open', { fullPage: false })
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('nav[aria-label="Mobile"] a[href^="/blog"]')])
    assert.match(page.url(), /\/blog\/$/)
    await page.waitForSelector('.jr-featured .jr-card')
    await close()
  })
})

/* ───────────── Journal landing ───────────── */

describe('journal landing', () => {
  t('shows the featured story, topic filters and cards on phone and desktop', async () => {
    for (const [name, viewport] of [['phone', PHONE], ['desktop', DESKTOP]]) {
      const { page, errors, close } = await open('/blog/', { viewport })
      await page.waitForSelector('.jr-featured .jr-card--featured')
      assert.match(await text(page, '.jr-featured .jr-card-title'), /Saturday at the transfusion centre/)
      const filters = await page.$$eval('.jr-filter button[aria-pressed]', (bs) => bs.map((b) => b.textContent.trim()))
      assert.ok(filters.length >= 3 && filters[0] === 'All stories', filters.join(','))
      if (name === 'phone') {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert.ok(overflow <= 0, `no horizontal scroll on phones (${overflow}px)`)
      }
      await shot(page, `landing-${name}`)
      noHydrationErrors(errors)
      await close()
    }
  })

  t('topic filter narrows the list, updates the URL and is restored from ?topic=', async () => {
    const { page, close } = await open('/blog/')
    await page.waitForSelector('.jr-filter button[aria-pressed]')
    const btn = await page.$$('.jr-filter button[aria-pressed]').then(async (bs) => {
      for (const b of bs) if ((await b.evaluate((x) => x.textContent.trim())) === 'Screening') return b
    })
    assert.ok(btn, 'Screening filter exists')
    await btn.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => location.search === '?topic=screening')
    assert.equal(await btn.evaluate((b) => b.getAttribute('aria-pressed')), 'true')
    const titles = await page.$$eval('.jr-card-title', (ts) => ts.map((x) => x.textContent))
    assert.ok(titles.length >= 1 && titles.every((x) => /carrier screening/i.test(x)), titles.join(' | '))
    await page.goto(`${mock.url}/blog/?topic=events`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('.jr-card-title')
    const evTitles = await page.$$eval('.jr-card-title', (ts) => ts.map((x) => x.textContent))
    assert.ok(evTitles.every((x) => /camp/i.test(x)), evTitles.join(' | '))
    await close()
  })
})

/* ───────────── Articles: three layouts ───────────── */

describe('articles', () => {
  for (const [layout, getPost] of [['story', () => story], ['guide', () => guide], ['event', () => event]]) {
    t(`${layout} layout renders from the injected article without hydration errors (phone + desktop)`, async () => {
      const post = getPost()
      for (const [name, viewport] of [['phone', PHONE], ['desktop', DESKTOP]]) {
        const { page, res, errors, close } = await open(`/blog/${post.slug}/`, { viewport })
        assert.equal(res.status(), 200)
        await page.waitForSelector(`.jr.jr-layout-${layout}`)
        assert.equal(await text(page, '.jr-title'), post.title)
        assert.equal(await page.$$eval('head title', (n) => n.length), 1, 'one <title>')
        assert.equal(await page.$$eval('link[rel="canonical"]', (n) => n.length), 1, 'one canonical')
        assert.equal(await page.$eval('link[rel="canonical"]', (n) => n.href), post.url)
        assert.match(await page.title(), /TWA Chennai Journal/)
        assert.ok(await page.$(`.jr-hero--${post.hero.style}`), `hero ${post.hero.style}`)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert.ok(overflow <= 0, `no horizontal scroll (${overflow}px)`)
        await assertImagesLoad(page)
        await shot(page, `article-${layout}-${name}`)
        noHydrationErrors(errors)
        await close()
      }
    })
  }

  t('story: quotes, wide image, byline, AI-assisted note and reviewer attribution', async () => {
    const { page, close } = await open(`/blog/${story.slug}/`)
    await page.waitForSelector('.jr-layout-story')
    assert.ok((await page.$$('.jr-quote')).length >= 1)
    assert.ok(await page.$('.jr-w-wide'))
    assert.match(await text(page, '.jr-reviewed'), /^Reviewed by Demo Reviewer/)
    assert.ok(await page.$('.jr-ai-note'))
    assert.ok(await page.$('.jr-cta a[href]'))
    await close()
  })

  t('guide: contents menu, FAQ, checklist and quiz work with the keyboard', async () => {
    const { page, errors, close } = await open(`/blog/${guide.slug}/`, { viewport: DESKTOP })
    await page.waitForSelector('.jr-layout-guide')

    // Contents: desktop nav links to every h2 anchor.
    const toc = await page.$$eval('.jr-toc--desktop a', (as) => as.map((a) => a.getAttribute('href')))
    const h2 = await page.$$eval('h2.jr-h2[id]', (hs) => hs.map((h) => '#' + h.id))
    assert.ok(h2.length >= 2)
    assert.deepEqual(toc, h2)

    // FAQ: Enter toggles, region shows, aria-expanded tracks state.
    const q = await page.$('.jr-faq-q button')
    await q.focus()
    assert.equal(await q.evaluate((b) => b.getAttribute('aria-expanded')), 'false')
    await page.keyboard.press('Enter')
    assert.equal(await q.evaluate((b) => b.getAttribute('aria-expanded')), 'true')
    const panelId = await q.evaluate((b) => b.getAttribute('aria-controls'))
    assert.equal(await page.$eval(`[id="${panelId}"]`, (p) => p.hidden), false)
    await page.keyboard.press('Space')
    assert.equal(await page.$eval(`[id="${panelId}"]`, (p) => p.hidden), true)

    // Checklist: Space ticks, progress is announced, state survives reload, Clear resets.
    const progress = () => text(page, '.jr-checklist-progress')
    const before = await progress()
    const box = await page.$('.jr-checklist input[type="checkbox"]')
    await box.focus()
    await page.keyboard.press('Space')
    assert.notEqual(await progress(), before)
    assert.match(await progress(), /^1 of \d+/)
    assert.equal(await page.$eval('.jr-checklist-progress', (p) => p.getAttribute('aria-live')), 'polite')
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('.jr-checklist input[type="checkbox"]')
    await page.waitForFunction(() => document.querySelector('.jr-checklist input[type="checkbox"]').checked)
    const clear = await page.$$('.jr-checklist button').then(async (bs) => {
      for (const b of bs) if (/Clear/.test(await b.evaluate((x) => x.textContent))) return b
    })
    await clear.focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.$eval('.jr-checklist input[type="checkbox"]', (c) => c.checked), false)

    // Quiz: choose with arrow keys, check, explanation revealed; Try again resets.
    const fs = await page.$('.jr-quiz-q')
    const radio = await fs.$('input[type="radio"]')
    await radio.focus()
    await page.keyboard.press('Space')
    const checkBtn = await fs.$$('button').then(async (bs) => {
      for (const b of bs) if (/Check answer/.test(await b.evaluate((x) => x.textContent))) return b
    })
    await checkBtn.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction((el) => /is-(correct|wrong)/.test(el.className), {}, fs)
    assert.ok(await fs.$('.jr-quiz-explanation'), 'explanation revealed')
    assert.match(await fs.$eval('.jr-quiz-verdict', (v) => v.textContent), /Correct|Not quite|Incorrect/i)
    await shot(page, 'guide-interactions-desktop')

    // Phone: contents menu is a disclosure.
    await page.setViewport(PHONE)
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('.jr-toc--mobile summary')
    await page.focus('.jr-toc--mobile summary')
    await page.keyboard.press('Enter')
    assert.equal(await page.$eval('.jr-toc--mobile', (d) => d.open), true)
    await shot(page, 'guide-toc-phone', { fullPage: false })
    noHydrationErrors(errors)
    await close()
  })

  t('event: timeline, highlights and a keyboard-operable gallery lightbox', async () => {
    const { page, errors, close } = await open(`/blog/${event.slug}/`)
    await page.waitForSelector('.jr-layout-event')
    assert.ok(await page.$('.jr-timeline li'))
    assert.ok(await page.$('.jr-highlights'))
    assert.ok(await page.$('.jr-event-meta'))
    const first = await page.$('.jr-gallery-grid button')
    const count = (await page.$$('.jr-gallery-grid button')).length
    await first.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('dialog.jr-lightbox')?.open)
    assert.match(await text(page, '.jr-lightbox-count [aria-hidden]'), new RegExp(`^1 / ${count}$`))
    await page.keyboard.press('ArrowRight')
    assert.match(await text(page, '.jr-lightbox-count [aria-hidden]'), new RegExp(`^2 / ${count}$`))
    await page.keyboard.press('ArrowLeft')
    assert.match(await text(page, '.jr-lightbox-count [aria-hidden]'), new RegExp(`^1 / ${count}$`))
    assert.equal(await text(page, '.jr-lightbox-count .jr-sr-only'), `Photo 1 of ${count}:`)
    assert.equal(await page.$eval('.jr-lightbox figcaption', (f) => f.getAttribute('aria-live')), 'polite')
    await shot(page, 'event-lightbox', { fullPage: false })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('dialog.jr-lightbox')?.open)
    assert.equal(await page.evaluate((el) => document.activeElement === el, first), true, 'focus returns to the opener')
    noHydrationErrors(errors)
    await close()
  })

  t('private preview is noindex, uncached, labelled as a preview; bad tokens and missing posts are refused', async () => {
    const { page, res, errors, close } = await open('/blog/preview/?token=demo-guide', { viewport: PHONE })
    assert.equal(res.status(), 200)
    assert.match(res.headers()['x-robots-tag'], /noindex/)
    assert.match(res.headers()['cache-control'], /no-store/)
    await page.waitForSelector('.jr-preview-banner')
    assert.match(await page.$eval('meta[name="robots"]', (m) => m.content), /noindex/)
    assert.match(await text(page, '.jr-ai-note'), /Not yet reviewed/i)
    await shot(page, 'preview-guide-phone', { fullPage: false })
    noHydrationErrors(errors)
    await close()

    const bad = await open('/blog/preview/?token=forged')
    assert.equal(bad.res.status(), 403)
    await bad.page.waitForSelector('.jr-message')
    assert.match(await text(bad.page, '.jr-message'), /preview/i)
    await bad.close()

    const gone = await open('/blog/demo-unpublished-article/')
    assert.equal(gone.res.status(), 410)
    await gone.page.waitForSelector('.jr-message')
    await gone.close()

    const missing = await open('/blog/no-such-article/')
    assert.equal(missing.res.status(), 404)
    await missing.close()
  })
})

/* ───────────── UPI donations ───────────── */

describe('UPI donation', () => {
  async function choosePreset(page, label) {
    const buttons = await page.$$('fieldset button[aria-pressed]')
    for (const b of buttons) {
      if ((await b.evaluate((x) => x.textContent)).includes(label)) {
        await b.click()
        return
      }
    }
    throw new Error(`preset ${label} not found`)
  }
  async function typeAmount(page, value) {
    await page.focus('#amount')
    await page.$eval('#amount', (el) => el.select())
    await page.keyboard.press('Backspace')
    await page.type('#amount', value)
    assert.equal(await page.$eval('#amount', (el) => el.value), value)
  }
  const lastIntent = () => [...mock.state.intents.values()].at(-1)

  t('desktop: preset → confirm → scannable QR with the approved UPI ID and amount', async () => {
    const { page, errors, close } = await open('/donate/')
    await page.waitForSelector('[data-testid="upi-confirm"]')
    await choosePreset(page, '₹8,500')
    assert.match(await text(page, '[data-testid="upi-confirm"]'), /Confirm ₹8,500 and show UPI QR/)
    await page.click('[data-testid="upi-confirm"]')
    await page.waitForSelector('[data-testid="upi-qr"]')
    const uri = await page.$eval('[data-testid="upi-qr"]', (el) => el.getAttribute('data-upi-uri'))
    assert.equal(uri, lastIntent().upi_uri, 'QR is drawn from the server-built link')
    const decoded = await decodeRenderedQr(page)
    assert.equal(decoded, uri, 'camera-decoded QR equals the payment link')
    const p = parseUpi(decoded)
    assert.equal(p.pa, VPA)
    assert.equal(p.am, '8500.00')
    assert.equal(p.cu, 'INR')
    assert.equal(await text(page, '[data-testid="upi-vpa"]'), VPA)
    assert.match(await text(page, '#upi-pay-title'), /Pay ₹8,500 to THALASSEMIA WELFARE ASSOCIATION/)
    assert.equal(await page.$('[data-testid="upi-app-button"]'), null, 'no app button on desktop')
    await page.$eval('.upi-panel--active', (el) => el.scrollIntoView())
    await shot(page, 'donate-desktop-qr', { fullPage: false })
    noHydrationErrors(errors)
    await close()
  })

  t('custom amount: validated, encoded exactly, and changing it withdraws the old QR', async () => {
    const { page, close } = await open('/donate/')
    await page.waitForSelector('[data-testid="upi-confirm"]')
    await typeAmount(page, '1234')
    assert.match(await text(page, '[data-testid="upi-confirm"]'), /Confirm ₹1,234/)
    await page.click('[data-testid="upi-confirm"]')
    await page.waitForSelector('[data-testid="upi-qr"]')
    const p = parseUpi(await decodeRenderedQr(page))
    assert.equal(p.am, '1234.00')
    assert.equal(p.pa, VPA)
    assert.equal(lastIntent().amount_paise, 123400)

    await typeAmount(page, '2000')
    await page.waitForSelector('[data-testid="upi-qr"]', { hidden: true })
    assert.match(await text(page, '[data-testid="upi-confirm"]'), /Confirm ₹2,000/)

    await typeAmount(page, '50')
    assert.equal(await page.$eval('[data-testid="upi-confirm"]', (b) => b.disabled), true, 'below ₹100 is refused')
    await typeAmount(page, '150000')
    assert.equal(await page.$eval('[data-testid="upi-confirm"]', (b) => b.disabled), true, 'above ₹1,00,000 is refused')
    assert.match(await text(page, '.upi-panel'), /bank transfer/i)
    await choosePreset(page, '₹1,02,000')
    assert.equal(await page.$eval('[data-testid="upi-confirm"]', (b) => b.disabled), true, 'the ₹1,02,000 preset points to bank transfer')
    await close()
  })

  t('Android: "Pay ₹X with a UPI app" opens the same upi:// link; fallback hint and QR remain', async () => {
    const { page, errors, close } = await open('/donate/', { viewport: PHONE, ua: UA.android })
    await page.waitForSelector('[data-testid="upi-confirm"]')
    await choosePreset(page, '₹2,500')
    assert.match(await text(page, '[data-testid="upi-confirm"]'), /Confirm ₹2,500 and pay by UPI/)
    await page.click('[data-testid="upi-confirm"]')
    await page.waitForSelector('[data-testid="upi-app-button"]')
    const btn = await page.$('[data-testid="upi-app-button"]')
    assert.equal(await btn.evaluate((a) => a.textContent.trim()), 'Pay ₹2,500 with a UPI app')
    const href = await btn.evaluate((a) => a.getAttribute('href'))
    assert.equal(href, lastIntent().upi_uri)
    const p = parseUpi(href)
    assert.equal(p.pa, VPA)
    assert.equal(p.am, '2500.00')
    const box = await btn.boundingBox()
    const panel = await page.$eval('.upi-panel--active', (el) => el.getBoundingClientRect().width)
    assert.ok(box.height >= 48 && box.width >= panel * 0.75, `large touch target (${Math.round(box.width)}×${Math.round(box.height)} in a ${Math.round(panel)}px panel)`)
    await shot(page, 'donate-android-button', { fullPage: false })

    // No UPI app installed: the link goes nowhere and the page stays visible → fallback hint.
    await page.evaluate(() => document.addEventListener('click', (e) => { if (e.target.closest('a[href^="upi:"]')) e.preventDefault() }, true))
    await btn.click()
    await page.waitForFunction(() => /No UPI app opened\?/.test(document.body.textContent), { timeout: 6000 })

    // The QR (same link) is available behind a disclosure.
    await page.click('.upi-qr-details summary')
    await page.waitForSelector('[data-testid="upi-qr"]', { visible: true })
    assert.equal(await decodeRenderedQr(page), href, 'QR and button carry the identical link')
    await shot(page, 'donate-android-fallback')

    // Optional UTR claim is accepted as unverified.
    await page.type('#upi-utr', '412345678901')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => /noted UTR ending 8901/.test(document.body.textContent))
    assert.equal(lastIntent().status, 'claimed')
    noHydrationErrors(errors)
    await close()
  })

  t('iPhone: app button plus Save-QR / copy-ID guidance', async () => {
    const { page, close } = await open('/donate/', { viewport: PHONE, ua: UA.ios })
    await page.waitForSelector('[data-testid="upi-confirm"]')
    await page.click('[data-testid="upi-confirm"]')
    await page.waitForSelector('[data-testid="upi-app-button"]')
    assert.equal(await page.$eval('[data-testid="upi-app-button"]', (a) => a.getAttribute('href')), lastIntent().upi_uri)
    assert.match(await text(page, '.upi-mobile'), /On iPhone, if no app opens/)
    assert.ok(await page.$('.upi-qr-details'))
    await shot(page, 'donate-ios', { fullPage: false })
    await close()
  })

  t('a payment link for any other recipient or amount is refused: no QR, no app button', async () => {
    const bad = [
      (u) => u.replace(`pa=${VPA}`, 'pa=someone.else@okbank'),
      (u) => u.replace('am=2500.00', 'am=25000.00'),
      (u) => u.replace('cu=INR', 'cu=USD'),
      (u) => u + `&pa=someone.else@okbank`,
    ]
    for (const tamper of bad) {
      const intercept = (r) => {
        if (r.method() !== 'POST' || !r.url().endsWith('/api/v1/donations/intents')) return false
        fetch(r.url(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: r.postData() })
          .then(async (res) => {
            const j = await res.json()
            j.data.upi_uri = tamper(j.data.upi_uri)
            r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(j) })
          })
          .catch(() => r.abort())
        return true
      }
      const { page, close } = await open('/donate/', { viewport: PHONE, ua: UA.android, intercept })
      await page.waitForSelector('[data-testid="upi-confirm"]')
      await choosePreset(page, '₹2,500')
      await page.click('[data-testid="upi-confirm"]')
      await page.waitForFunction(() => /did not match your amount/.test(document.body.textContent))
      assert.equal(await page.$('[data-testid="upi-app-button"]'), null)
      assert.equal(await page.$('[data-testid="upi-qr"]'), null)
      await close()
    }
  })

  t('when UPI is not configured the page falls back to bank transfer and the pledge form', async () => {
    mock.state.donationsEnabled = false
    try {
      const { page, close } = await open('/donate/', { viewport: PHONE, ua: UA.android })
      await page.waitForFunction(() => /UPI QR is unavailable right now/.test(document.body.textContent))
      assert.equal(await page.$('[data-testid="upi-confirm"]'), null)
      assert.ok(await page.$('form button[type="submit"]'), 'pledge form still available')
      await shot(page, 'donate-unavailable', { fullPage: false })
      await close()
    } finally {
      mock.state.donationsEnabled = true
    }
  })
})

describe('forms', () => {
  /** Answers Web3Forms requests with the next queued reply; records what each submission carried. */
  function web3forms(replies) {
    const sent = []
    const intercept = (r) => {
      if (!r.url().startsWith('https://api.web3forms.com/')) return false
      if (r.method() === 'OPTIONS') { r.respond({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST' } }); return true }
      sent.push(JSON.parse(r.postData() || '{}'))
      const reply = replies.shift() ?? { status: 200, body: { success: true } }
      r.respond({ status: reply.status, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: reply.html ? 'text/html' : 'application/json', body: reply.html ?? JSON.stringify(reply.body) })
      return true
    }
    return { sent, intercept }
  }
  const fillIn = async (page, sel, value) => {
    await page.focus(sel)
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control')
    await page.keyboard.press('Backspace')
    await page.type(sel, value)
  }

  t('contact: one linked summary of what to fix, then a delivered message with feedback', async () => {
    const mockForms = web3forms([])
    const { page, errors, close } = await open('/contact/', { intercept: mockForms.intercept })
    await page.click('form button[type="submit"]')
    await page.waitForSelector('[data-testid="form-errors"]')
    const summary = await text(page, '[data-testid="form-errors"]')
    for (const label of ['Name', 'Email', 'Subject', 'Message']) assert.match(summary, new RegExp(label))
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'form-errors', 'summary takes focus')
    assert.equal(await page.$eval('#c-name', (e) => e.getAttribute('aria-invalid')), 'true')
    await page.click('[data-testid="form-errors"] a')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'c-name', 'links move to the field')
    assert.equal(mockForms.sent.length, 0, 'nothing sent while invalid')

    await fillIn(page, '#c-name', 'Test Visitor')
    await fillIn(page, '#c-email', 'not-an-email')
    await fillIn(page, '#c-subject', 'Testing the form')
    await fillIn(page, '#c-msg', 'Hello from the automated form test.')
    await page.click('form button[type="submit"]')
    await page.waitForFunction(() => /email address like/.test(document.querySelector('[data-testid="form-errors"]')?.textContent ?? ''))
    await fillIn(page, '#c-email', 'visitor@example.test')
    await page.click('form button[type="submit"]')
    await page.waitForSelector('[data-testid="form-sent"]')
    assert.equal(mockForms.sent.length, 1)
    assert.equal(mockForms.sent[0].email, 'visitor@example.test')
    assert.equal(mockForms.sent[0].botcheck, false)
    assert.ok(mockForms.sent[0].access_key, 'access key sent')
    assert.equal(await page.$eval('#c-msg', (e) => e.value), '', 'form cleared after sending')
    assert.equal(await page.$('[data-testid="form-errors"]'), null)
    noHydrationErrors(errors)
    await close()
  })

  t('contact: a failed send keeps the text, offers retry and an email fallback; retry delivers', async () => {
    const mockForms = web3forms([{ status: 502, html: '<h1>Bad gateway</h1>' }])
    const { page, close } = await open('/contact/', { intercept: mockForms.intercept })
    await fillIn(page, '#c-name', 'Test Visitor')
    await fillIn(page, '#c-email', 'visitor@example.test')
    await fillIn(page, '#c-subject', 'Outage test')
    await fillIn(page, '#c-msg', 'This should survive a failed send.')
    await page.click('form button[type="submit"]')
    await page.waitForSelector('[data-testid="form-send-failed"]')
    assert.match(await text(page, '[data-testid="form-send-failed"]'), /was not sent.*still in the form/)
    assert.equal(await page.$eval('#c-msg', (e) => e.value), 'This should survive a failed send.')
    const mailto = await page.$eval('[data-testid="form-send-failed"] a', (a) => a.getAttribute('href'))
    assert.match(mailto, /^mailto:office@twachennai\.org\?subject=Outage%20test&body=.*This%20should%20survive/)
    await shot(page, 'contact-send-failed', { fullPage: false })
    const retry = await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="form-send-failed"] button')].find((b) => b.textContent === 'Try again'))
    await retry.asElement().click()
    await page.waitForSelector('[data-testid="form-sent"]')
    assert.equal(mockForms.sent.length, 2)
    assert.equal(await page.$('[data-testid="form-send-failed"]'), null)
    await close()
  })

  t('spam trap: a filled honeypot sends nothing but looks like success', async () => {
    const mockForms = web3forms([])
    const { page, close } = await open('/contact/', { intercept: mockForms.intercept })
    assert.equal(await page.$eval('[data-honeypot]', (e) => e.getAttribute('aria-hidden')), 'true')
    assert.equal(await page.$eval('[data-honeypot] input', (e) => e.tabIndex), -1)
    await page.type('[data-honeypot] input', 'http://spam.example')
    await fillIn(page, '#c-name', 'Spam Bot')
    await fillIn(page, '#c-email', 'bot@example.test')
    await fillIn(page, '#c-subject', 'Buy now')
    await fillIn(page, '#c-msg', 'Totally legitimate message.')
    await page.click('form button[type="submit"]')
    await page.waitForSelector('[data-testid="form-sent"]')
    assert.equal(mockForms.sent.length, 0)
    await close()
  })

  t('volunteer and pledge forms validate role, phone and PAN before sending', async () => {
    const vol = web3forms([])
    const v = await open('/get-involved/', { intercept: vol.intercept })
    await v.page.click('#apply form button[type="submit"]')
    await v.page.waitForSelector('[data-testid="form-errors"]')
    assert.match(await text(v.page, '[data-testid="form-errors"]'), /Role you.re interested in \*: This is required/)
    await fillIn(v.page, '#v-phone', 'call me maybe')
    await v.page.click('#apply form button[type="submit"]')
    await v.page.waitForFunction(() => /Use digits, spaces or hyphens/.test(document.querySelector('[data-testid="form-errors"]')?.textContent ?? ''))
    assert.equal(vol.sent.length, 0)
    await v.close()

    const pledge = web3forms([])
    const d = await open('/donate/', { intercept: pledge.intercept })
    await fillIn(d.page, '#name', 'Test Donor')
    await fillIn(d.page, '#email', 'donor@example.test')
    await fillIn(d.page, '#pan', 'ABC123')
    const submitPledge = () => d.page.click('form[aria-labelledby="donate-form-heading"] button[type="submit"]')
    const pledgeError = (re) => d.page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-testid="form-errors"]')?.textContent ?? ''), {}, re.source)
    await submitPledge()
    await pledgeError(/A PAN is 10 characters/)
    // The phone number is mandatory, and must be a whole one.
    await pledgeError(/Phone \*: This is required/)
    for (const bad of ['98400', 'call me maybe', '98400 1234']) {
      await fillIn(d.page, '#phone', bad)
      await submitPledge()
      await pledgeError(/Phone \*: Enter a full phone number/)
    }
    assert.equal(pledge.sent.length, 0)
    await fillIn(d.page, '#phone', '+91 98400 12345')
    await fillIn(d.page, '#pan', 'ABCDE1234F')
    await d.page.click('form[aria-labelledby="donate-form-heading"] button[type="submit"]')
    await d.page.waitForSelector('[data-testid="form-sent"]')
    assert.equal(pledge.sent[0].pan, 'ABCDE1234F')
    assert.equal(pledge.sent[0].phone, '+91 98400 12345')
    assert.equal(pledge.sent[0].subject, 'New Donation Pledge — TWA Chennai')
    await d.close()
  })
})

process.on('exit', () => {
  if (!SKIP && existsSync(SHOTS)) writeFileSync(join(SHOTS, 'README.txt'), 'Screenshots from tests/ui.test.mjs. Regenerated on every run; not committed.\n')
})
