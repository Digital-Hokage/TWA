#!/usr/bin/env node
// Site audit: crawls the static export in out/ through tests/mock-server.mjs (which also mocks the
// PHP API) with a local Chromium (Edge on Windows) and reports, per page:
//   • broken internal links, missing anchors, failed requests, console errors
//   • metadata: title, description, canonical, Open Graph / Twitter, robots, h1, JSON-LD
//   • images without alt text or intrinsic size, oversized images
//   • axe-core WCAG 2.2 A/AA violations, horizontal overflow on a 360px phone
//   • tel:/mailto: values (to spot inconsistent contact details)
//   • performance on a throttled phone (slow 4G, 4× CPU): FCP, LCP, CLS, TBT, bytes by type
//
//   npm run build && node scripts/site-audit.mjs --label before [--external] [--runs 3]
//
// Writes test-results/audit/<label>.json and prints a summary. Compare two runs with
//   node scripts/site-audit.mjs --compare before after
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'out')
const DIR = join(ROOT, 'test-results/audit')
const args = process.argv.slice(2)
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] ?? true) : d }
const flag = (name) => args.includes(`--${name}`)

if (flag('compare')) {
  const [a, b] = args.slice(args.indexOf('--compare') + 1)
  compare(JSON.parse(readFileSync(join(DIR, `${a}.json`), 'utf8')), JSON.parse(readFileSync(join(DIR, `${b}.json`), 'utf8')))
  process.exit(0)
}

const LABEL = opt('label', 'audit')
const RUNS = Number(opt('runs', 3))
const PERF_PAGES = ['/', '/donate/', '/programs/', '/contact/', '/what-is-thalassemia/', '/about/', '/get-involved/', '/blog/']
const BROWSER = [process.env.BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean).find((p) => existsSync(p))
if (!BROWSER) { console.error('No Chromium browser found; set BROWSER_PATH'); process.exit(2) }
if (!existsSync(join(OUT, 'index.html'))) { console.error('Run `npm run build` first'); process.exit(2) }

const { default: puppeteer } = await import('puppeteer-core')
const { startMockServer } = await import('../tests/mock-server.mjs')
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

/** Every exported HTML route except internal shells. */
function routes() {
  const list = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) { if (!['_next', 'api', '__shell'].includes(name)) walk(p); continue }
      if (name !== 'index.html') continue
      const rel = '/' + relative(OUT, d).split(sep).join('/')
      list.push(rel === '/' ? '/' : `${rel}/`)
    }
  }
  walk(OUT)
  return list.sort()
}

const PHONE = { width: 360, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
const DESKTOP = { width: 1366, height: 900 }

const mock = await startMockServer()
const browser = await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ['--no-first-run', '--disable-extensions'] })
const report = { label: LABEL, at: new Date().toISOString(), pages: {}, perf: {}, external: {}, contact: { tel: {}, mailto: {} } }

async function newPage(viewport) {
  const ctx = await browser.createBrowserContext()
  const page = await ctx.newPage()
  await page.setViewport(viewport)
  await page.setRequestInterception(true)
  page.on('request', (r) => (r.url().startsWith(mock.url) || r.url().startsWith('data:') ? r.continue() : r.abort('blockedbyclient')))
  return { page, ctx }
}

const statusCache = new Map()
async function status(url) {
  if (!statusCache.has(url)) statusCache.set(url, fetch(url, { redirect: 'manual' }).then((r) => r.status).catch(() => 0))
  return statusCache.get(url)
}

for (const route of routes()) {
  const entry = { failed: [], console: [], links: { broken: [], anchors: [] }, meta: {}, images: [], axe: [], overflow: null }
  for (const [vpName, vp] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    const { page, ctx } = await newPage(vp)
    page.on('requestfailed', (r) => { if (r.failure()?.errorText !== 'net::ERR_BLOCKED_BY_CLIENT') entry.failed.push(`${vpName} ${r.url().replace(mock.url, '')} ${r.failure()?.errorText}`) })
    page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(mock.url) && !r.url().includes('/api/')) entry.failed.push(`${vpName} ${r.status()} ${r.url().replace(mock.url, '')}`) })
    page.on('pageerror', (e) => entry.console.push(`${vpName} pageerror ${e.message.slice(0, 200)}`))
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_BLOCKED/.test(m.text())) entry.console.push(`${vpName} ${m.text().slice(0, 200)}`) })
    const res = await page.goto(mock.url + route, { waitUntil: 'networkidle0', timeout: 60000 })
    entry.status = res.status()
    // Scroll through so lazy images load and reveal animations finish.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)) }
      window.scrollTo(0, 0)
    })
    await new Promise((r) => setTimeout(r, 400))

    if (vpName === 'desktop') {
      entry.meta = await page.evaluate(() => {
        const m = (sel, attr = 'content') => document.querySelector(sel)?.getAttribute(attr) ?? null
        return {
          title: document.title, description: m('meta[name="description"]'), canonical: m('link[rel="canonical"]', 'href'),
          robots: m('meta[name="robots"]'), lang: document.documentElement.lang,
          og: { title: m('meta[property="og:title"]'), description: m('meta[property="og:description"]'), image: m('meta[property="og:image"]'), url: m('meta[property="og:url"]'), type: m('meta[property="og:type"]') },
          twitter: { card: m('meta[name="twitter:card"]'), image: m('meta[name="twitter:image"]') },
          h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.replace(/\s+/g, ' ').trim()),
          headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1])),
          jsonld: document.querySelectorAll('script[type="application/ld+json"]').length,
        }
      })
      const links = await page.$$eval('a[href]', (as) => as.map((a) => ({ href: a.getAttribute('href'), abs: a.href, text: (a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 60), target: a.target, rel: a.rel })))
      for (const l of links) {
        if (l.href.startsWith('tel:')) { (report.contact.tel[l.href] ??= new Set()).add(route); continue }
        if (l.href.startsWith('mailto:')) { (report.contact.mailto[l.href.split('?')[0]] ??= new Set()).add(route); continue }
        if (l.abs.startsWith(mock.url)) {
          const u = new URL(l.abs)
          if (u.pathname.startsWith('/api/')) continue
          const s = await status(u.origin + u.pathname)
          if (s >= 400 || s === 0) entry.links.broken.push(`${s} ${l.href} "${l.text}"`)
          if (u.hash && u.hash.length > 1) {
            if (u.pathname === new URL(mock.url + route).pathname) {
              const ok = await page.evaluate((id) => !!document.getElementById(decodeURIComponent(id)), u.hash.slice(1))
              if (!ok) entry.links.anchors.push(l.href)
            }
          }
        } else if (/^https?:/.test(l.abs)) {
          (report.external[l.abs] ??= { pages: new Set(), text: l.text, target: l.target, rel: l.rel }).pages.add(route)
        }
      }
      entry.images = await page.$$eval('img', (imgs) => imgs.map((i) => ({
        src: i.currentSrc || i.getAttribute('src'), alt: i.getAttribute('alt'), loading: i.getAttribute('loading'),
        sized: i.hasAttribute('width') && i.hasAttribute('height') || getComputedStyle(i).aspectRatio !== 'auto' || i.closest('[style*="aspect-ratio"]') !== null,
        natural: [i.naturalWidth, i.naturalHeight], shown: [Math.round(i.getBoundingClientRect().width), Math.round(i.getBoundingClientRect().height)], broken: i.complete && i.naturalWidth === 0,
      })))
    }

    await page.evaluate(AXE)
    const axe = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }, resultTypes: ['violations'] })
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, help: v.help, targets: v.nodes.slice(0, 4).map((n) => n.target.join(' ')) }))
    })
    for (const v of axe) entry.axe.push({ vp: vpName, ...v })
    if (vpName === 'phone') {
      entry.overflow = await page.evaluate(() => {
        const w = document.documentElement.clientWidth
        if (document.documentElement.scrollWidth <= w + 1) return null
        const wide = [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > w + 1 && getComputedStyle(el).position !== 'fixed')
        return { scrollWidth: document.documentElement.scrollWidth, width: w, culprits: wide.slice(0, 5).map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`) }
      })
    }
    await ctx.close()
  }
  report.pages[route] = entry
  process.stdout.write('.')
}
process.stdout.write('\n')

/* ── External links (opt-in: they leave this machine) ── */
if (flag('external')) {
  for (const [url, info] of Object.entries(report.external)) {
    let s = 0
    try {
      const r = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Mozilla/5.0 (site link check)' } })
      s = r.status
    } catch (e) { s = `error ${e.cause?.code ?? e.name}` }
    info.status = s
  }
}

/* ── Performance on a throttled phone ── */
for (const route of PERF_PAGES) {
  if (!report.pages[route]) continue
  const runs = []
  for (let i = 0; i < RUNS; i++) {
    const { page, ctx } = await newPage({ width: 412, height: 823, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625 })
    const cdp = await page.createCDPSession()
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const bytes = {}
    const types = new Map()
    cdp.on('Network.responseReceived', (e) => types.set(e.requestId, e.type))
    cdp.on('Network.loadingFinished', (e) => { const t = types.get(e.requestId) ?? 'Other'; bytes[t] = (bytes[t] ?? 0) + e.encodedDataLength })
    await page.evaluateOnNewDocument(() => {
      window.__perf = { lcp: 0, cls: 0, long: [] }
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value }).observe({ type: 'layout-shift', buffered: true })
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.long.push([e.startTime, e.duration]) }).observe({ type: 'longtask', buffered: true })
    })
    await page.goto(mock.url + route, { waitUntil: 'load', timeout: 120000 })
    await new Promise((r) => setTimeout(r, 2500))
    const m = await page.evaluate(() => {
      const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0
      const nav = performance.getEntriesByType('navigation')[0]
      const tbt = window.__perf.long.filter(([s]) => s >= fcp).reduce((a, [, d]) => a + Math.max(0, d - 50), 0)
      return { fcp, lcp: window.__perf.lcp, cls: window.__perf.cls, tbt, load: nav.loadEventEnd, requests: performance.getEntriesByType('resource').length + 1 }
    })
    runs.push({ ...m, bytes })
    await ctx.close()
  }
  const med = (k) => { const v = runs.map((r) => r[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)] }
  const sum = (r) => Object.values(r.bytes).reduce((a, b) => a + b, 0)
  const mid = runs.slice().sort((a, b) => sum(a) - sum(b))[Math.floor(runs.length / 2)]
  report.perf[route] = { runs: runs.length, fcp: med('fcp'), lcp: med('lcp'), cls: Number(med('cls').toFixed(4)), tbt: med('tbt'), load: med('load'), requests: med('requests'), kb: Math.round(sum(mid) / 1024), kbByType: Object.fromEntries(Object.entries(mid.bytes).map(([k, v]) => [k, Math.round(v / 1024)])) }
}

await browser.close()
await mock.close()

/* ── Write + summarise ── */
const plain = JSON.parse(JSON.stringify(report, (k, v) => (v instanceof Set ? [...v] : v)))
mkdirSync(DIR, { recursive: true })
writeFileSync(join(DIR, `${LABEL}.json`), JSON.stringify(plain, null, 2))
summarise(plain)
console.log(`\nWrote ${relative(ROOT, join(DIR, `${LABEL}.json`))}`)

function summarise(r) {
  const issues = []
  for (const [route, p] of Object.entries(r.pages)) {
    const m = p.meta
    const seo = []
    if (!m.title) seo.push('no title')
    if (!m.description) seo.push('no description')
    if (!m.canonical) seo.push('no canonical')
    if (!m.og?.image) seo.push('no og:image')
    if (!m.og?.url) seo.push('no og:url')
    if (m.h1?.length !== 1) seo.push(`${m.h1?.length ?? 0} h1`)
    const skips = (m.headings ?? []).filter((h, i, a) => i > 0 && h > a[i - 1] + 1).length
    if (skips) seo.push(`${skips} heading-level skips`)
    const imgs = p.images.filter((i) => i.alt === null).length
    const big = p.images.filter((i) => i.shown[0] > 0 && i.natural[0] > i.shown[0] * 3.2).map((i) => i.src)
    const broken = p.images.filter((i) => i.broken).map((i) => i.src)
    const row = [route, p.status,
      p.links.broken.length ? `broken links: ${p.links.broken.join('; ')}` : '',
      p.links.anchors.length ? `missing anchors: ${p.links.anchors.join(' ')}` : '',
      p.failed.length ? `failed: ${[...new Set(p.failed)].join('; ')}` : '',
      p.console.length ? `console: ${[...new Set(p.console)].join('; ')}` : '',
      seo.length ? `seo: ${seo.join(', ')}` : '',
      imgs ? `${imgs} img without alt` : '', big.length ? `oversized: ${big.join(' ')}` : '', broken.length ? `broken img: ${broken.join(' ')}` : '',
      p.axe.length ? `axe: ${[...new Set(p.axe.map((v) => `${v.id}(${v.impact},${v.n})`))].join(' ')}` : '',
      p.overflow ? `overflow ${p.overflow.scrollWidth}>${p.overflow.width} ${p.overflow.culprits.join(' ')}` : '']
    const text = row.slice(2).filter(Boolean)
    if (text.length) issues.push(`${route} [${p.status}]\n   ${text.join('\n   ')}`)
  }
  console.log(`\n== ${r.label}: ${Object.keys(r.pages).length} pages ==`)
  console.log(issues.join('\n') || 'no page issues')
  console.log('\ntel:', Object.keys(r.contact.tel).join(', '))
  console.log('mailto:', Object.keys(r.contact.mailto).join(', '))
  const ext = Object.entries(r.external)
  console.log(`external links: ${ext.length}` + (ext.some(([, v]) => v.status) ? ' · not OK: ' + ext.filter(([, v]) => v.status && v.status !== 200).map(([u, v]) => `${v.status} ${u}`).join(', ') : ''))
  console.log('\nperf (phone, slow 4G, 4x CPU; medians)')
  console.log('route'.padEnd(24), 'FCP'.padStart(6), 'LCP'.padStart(6), 'CLS'.padStart(7), 'TBT'.padStart(6), 'KB'.padStart(6), 'req'.padStart(4), ' JS KB')
  for (const [route, p] of Object.entries(r.perf)) console.log(route.padEnd(24), String(Math.round(p.fcp)).padStart(6), String(Math.round(p.lcp)).padStart(6), String(p.cls).padStart(7), String(Math.round(p.tbt)).padStart(6), String(p.kb).padStart(6), String(p.requests).padStart(4), ' ' + (p.kbByType.Script ?? 0))
}

function compare(a, b) {
  console.log(`perf ${a.label} → ${b.label} (phone, slow 4G, 4x CPU; medians)`)
  console.log('route'.padEnd(24), 'LCP ms'.padStart(14), 'CLS'.padStart(16), 'TBT ms'.padStart(12), 'KB'.padStart(12), 'JS KB'.padStart(12))
  for (const route of Object.keys(a.perf)) {
    const x = a.perf[route], y = b.perf[route]
    if (!y) continue
    const f = (p, q, d = 0) => `${p.toFixed(d)}→${q.toFixed(d)}`
    console.log(route.padEnd(24), f(x.lcp, y.lcp).padStart(14), f(x.cls, y.cls, 3).padStart(16), f(x.tbt, y.tbt).padStart(12), f(x.kb, y.kb).padStart(12), f(x.kbByType.Script ?? 0, y.kbByType.Script ?? 0).padStart(12))
  }
  const count = (r) => Object.values(r.pages).reduce((n, p) => n + p.axe.reduce((m, v) => m + v.n, 0), 0)
  const links = (r) => Object.values(r.pages).reduce((n, p) => n + p.links.broken.length + p.links.anchors.length, 0)
  console.log(`\naxe violation nodes: ${count(a)} → ${count(b)} · broken links/anchors: ${links(a)} → ${links(b)}`)
}
