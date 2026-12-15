// Node stand-in for the LiteSpeed host, used by the browser tests (tests/ui.test.mjs) and for
// local viewing without PHP:
//
//   npm run build && node tests/mock-server.mjs 8094     → http://127.0.0.1:8094/blog/
//
// Serves ./out with the same clean-URL rules, renders /blog/<slug>/ and /blog/preview/ by
// injecting the article into the exported shell as journal-kit's Pages (api/page.php) does, and
// mocks the public Journal API and the donation endpoints. Demo drafts come from
// public/api/schema/examples. The UPI link is built with the same algorithm as
// donations.php (upi_uri). Mock data only — nothing here talks to a bank or provider.
import http from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, extname, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'out')
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export const VPA = 'PPQR01.REORGO@iob'
export const PAYEE = 'THALASSEMIA WELFARE ASSOCIATION'

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain', '.xml': 'application/xml',
}

/* ───────────── Journal: same normalisation and public view as journal-kit's Reader ───────────── */

// Layout presets come from the kit contract; topics, branding and the data element from TWA's site.json.
const CONTRACT = JSON.parse(readFileSync(join(ROOT, 'packages/journal-kit/contract/contract.json'), 'utf8'))
export const SITE = JSON.parse(readFileSync(join(ROOT, 'integrations/twa-journal/site.json'), 'utf8'))
const LAYOUT_DEFAULTS = Object.fromEntries(Object.entries(CONTRACT.layouts).map(([k, l]) => [k, { palette: l.palette, withImage: l.hero_with_image, withoutImage: l.hero_without_image, sensitive: l.always_sensitive }]))
const HEALTH_TOPICS = SITE.topics.filter((t) => t.sensitive).map((t) => t.id)

const slugify = (t) => t.normalize('NFKD').replace(/[^\x00-\x7F]/g, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().replace(/^-+|-+$/g, '').slice(0, 60) || 'section'

function normaliseBlocks(blocks) {
  const used = new Set()
  return blocks.map((b) => {
    switch (b.type) {
      case 'heading': {
        const base = b.id ?? slugify(b.text)
        let id = base
        for (let n = 2; used.has(id); n++) id = `${base}-${n}`
        used.add(id)
        return { type: 'heading', text: b.text, level: b.level ?? 2, id }
      }
      case 'quote': return { style: 'pull', ...b }
      case 'image': return { width: 'content', ...b }
      case 'list': return { style: 'bullet', ...b }
      case 'callout': return { tone: 'info', ...b }
      default: return b
    }
  })
}

function readingMinutes(blocks) {
  let words = 0
  const walk = (x) => {
    if (typeof x === 'string') words += x.trim().split(/\s+/).filter(Boolean).length
    else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) if (!['src', 'href', 'url', 'type', 'id', 'style', 'tone', 'width', 'level'].includes(k)) walk(y)
  }
  walk(blocks)
  return Math.max(1, Math.ceil(words / CONTRACT.limits.words_per_minute))
}

function publicView(c, base, { featured = false, publishedAt, review = null, preview = null } = {}) {
  const d = LAYOUT_DEFAULTS[c.layout] ?? LAYOUT_DEFAULTS.story
  const image = c.hero?.image ?? null
  let style = c.hero?.style ?? null
  if (style === null || (style !== 'typographic' && !image)) style = image ? d.withImage : d.withoutImage
  const blocks = normaliseBlocks(c.blocks)
  const view = {
    slug: c.slug,
    url: `${base}/blog/${c.slug}/`,
    title: c.title,
    dek: c.dek ?? null,
    summary: c.summary,
    layout: c.layout,
    palette: c.palette ?? d.palette,
    hero: { style, image, kicker: c.hero?.kicker ?? null },
    topics: c.topics ?? [],
    health_content: c.health_content === true || d.sensitive || (c.topics ?? []).some((t) => HEALTH_TOPICS.includes(t)),
    language: c.language ?? 'en',
    byline: { authors: c.byline?.authors ?? [] },
    event: c.event ?? null,
    sources: c.sources ?? [],
    blocks,
    seo: { title: c.seo?.title ?? c.title, description: c.seo?.description ?? c.summary, image: c.seo?.social_image ?? image },
    published_at: publishedAt,
    updated_at: null,
    review,
    ai_assisted: Boolean(c.submitted_by?.agent),
    reading_minutes: readingMinutes(blocks),
    featured,
  }
  if (preview) view.preview = preview
  return view
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function articleHead(post, indexable, base) {
  const img = post.seo.image ? (post.seo.image.src.startsWith('/') ? base + post.seo.image.src : post.seo.image.src) : base + SITE.seo.default_image
  return [
    `<title>${esc(post.seo.title)}${esc(SITE.seo.title_suffix)}</title>`,
    `<meta name="description" content="${esc(post.seo.description)}"/>`,
    `<link rel="canonical" href="${esc(post.url)}"/>`,
    `<meta name="robots" content="${indexable ? 'index, follow, max-image-preview:large' : 'noindex, nofollow, noarchive'}"/>`,
    `<meta property="og:type" content="article"/>`,
    `<meta property="og:title" content="${esc(post.seo.title)}"/>`,
    `<meta property="og:description" content="${esc(post.seo.description)}"/>`,
    `<meta property="og:url" content="${esc(post.url)}"/>`,
    `<meta property="og:image" content="${esc(img)}"/>`,
    `<meta name="twitter:card" content="summary_large_image"/>`,
  ].join('')
}

/** JSON encoding equivalent to PHP's JSON_HEX_TAG|AMP|APOS|QUOT inside a <script>. */
const scriptJson = (data) => JSON.stringify(data).replace(/</g, '\\u003C').replace(/>/g, '\\u003E').replace(/&/g, '\\u0026').replace(/'/g, '\\u0027')

/** Same splice as page.php inject(): strip per-page tags from <head>, add ours, JSON after <body>. */
export function inject(html, head, data) {
  const pos = html.toLowerCase().indexOf('</head>')
  if (pos !== -1) {
    const headPart = html.slice(0, pos)
      .replace(/<title>[\s\S]*?<\/title>/gi, '')
      .replace(/<meta\s+(?:name|property)="(?:description|robots|googlebot|og:[^"]*|twitter:[^"]*|article:[^"]*)"[^>]*>/gi, '')
      .replace(/<link\s+rel="canonical"[^>]*>/gi, '')
    html = headPart + head + html.slice(pos)
  }
  const script = `<script id="${SITE.data_element_id}" type="application/json">${scriptJson(data)}</script>`
  const m = /<body[^>]*>/i.exec(html)
  return m ? html.slice(0, m.index + m[0].length) + script + html.slice(m.index + m[0].length) : html
}

/* ───────────── Donations: same rules as donations.php ───────────── */

const upiEncode = (v) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%40/g, '@')
const upiAmount = (p) => `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`
export function inrDisplay(p) {
  const r = String(Math.floor(p / 100))
  const last3 = r.slice(-3)
  const rest = r.slice(0, -3)
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3
  return '₹' + grouped + (p % 100 ? '.' + String(p % 100).padStart(2, '0') : '')
}
export function upiUri(cfg, paise, reference) {
  const params = { pa: cfg.vpa, pn: cfg.payee_name, tr: reference, tn: `TWA Chennai donation ${reference}`, am: upiAmount(paise), cu: 'INR' }
  return 'upi://pay?' + Object.entries(params).map(([k, v]) => `${k}=${upiEncode(v)}`).join('&')
}
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const randomCode = (n) => Array.from(crypto.randomBytes(n), (b) => CROCKFORD[b % 32]).join('')

/* ───────────── Server ───────────── */

export async function startMockServer({ port = 0 } = {}) {
  const state = {
    donationsEnabled: true,
    intents: new Map(),
    requests: [],
    donations: {
      vpa: VPA, payee_name: PAYEE, campaign_label: 'Lifelong thalassemia care', min_paise: 10000, max_paise: 10000000,
      presets: [
        { amount_paise: 250000, label: 'One month of medicines for one patient' },
        { amount_paise: 850000, label: 'Full monthly care for one patient' },
        { amount_paise: 2550000, label: 'Full monthly care for three patients' },
        { amount_paise: 10200000, label: 'One year of care for one patient' },
      ],
      qr: { size: 280, margin: 4, ecc: 'M', dark: '#000000', light: '#FFFFFF', frame: 'card', caption: 'Scan with any UPI app', show_vpa: true, contrast_adjusted: false },
    },
  }
  const shell = readFileSync(join(OUT, 'blog/__shell/index.html'), 'utf8')
  const examples = ['demo-story', 'demo-guide', 'demo-event'].map((n) => JSON.parse(readFileSync(join(ROOT, `public/api/schema/examples/${n}.json`), 'utf8')))
  let base = ''

  const posts = () => {
    const dates = ['2026-12-01T09:00:00+05:30', '2026-11-25T09:00:00+05:30', '2026-11-22T09:00:00+05:30']
    return examples.map((c, i) => {
      const view = publicView(c, base, { featured: i === 0, publishedAt: dates[i] })
      view.review = { name: 'Demo Reviewer', credentials: view.health_content ? 'Placeholder for TWA medical reviewer' : 'TWA editor (demo)', reviewed_at: dates[i] }
      return view
    })
  }
  const previewFor = (token) => {
    const m = /^demo-(story|guide|event)$/.exec(token ?? '')
    if (!m) return null
    const c = examples.find((e) => e.layout === m[1])
    return publicView(c, base, { publishedAt: '2026-12-10T10:00:00+05:30', preview: { revision: 1, latest_revision: 1, status: 'draft', submitted_by: `agent:${c.submitted_by?.agent ?? 'demo'}`, submitted_at: '2026-12-10T10:00:00+05:30' } })
  }

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', ...headers })
    res.end(body)
  }
  const json = (res, status, obj, headers = {}) => send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  const ok = (res, data, status = 200) => json(res, status, { ok: true, data })
  const fail = (res, status, code, message, extra = {}) => json(res, status, { ok: false, error: { code, message, ...extra } })
  const html = (res, status, body, headers = {}) => send(res, status, body, { 'Content-Type': 'text/html; charset=utf-8', ...headers })
  const notFound = (res) => html(res, 404, readFileSync(join(OUT, '404.html'), 'utf8'))
  const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c }); req.on('end', () => resolve(b)) })

  async function handle(req, res) {
    const url = new URL(req.url, base)
    const path = decodeURIComponent(url.pathname)
    state.requests.push({ method: req.method, path })

    /* Public journal API */
    if (path === '/api/v1/public/posts') return ok(res, { posts: posts().map(({ blocks, sources, ...p }) => p) })
    let m = /^\/api\/v1\/public\/posts\/([a-z0-9-]+)$/.exec(path)
    if (m) {
      const p = posts().find((x) => x.slug === m[1])
      return p ? ok(res, { post: p }) : fail(res, 404, 'not_found', 'No published article has this address.')
    }
    if (path === '/api/v1/public/preview') {
      const p = previewFor(url.searchParams.get('token'))
      return p ? ok(res, { post: p }) : fail(res, 403, 'preview_invalid', 'This preview link is invalid or has expired.')
    }

    /* Donations */
    if (path === '/api/v1/donations/config') {
      if (!state.donationsEnabled) return fail(res, 503, 'not_configured', 'UPI donations are not configured.')
      const d = state.donations
      return ok(res, {
        enabled: true, currency: 'INR', campaign_label: d.campaign_label,
        presets: d.presets.map((p) => ({ ...p, upi_eligible: p.amount_paise >= d.min_paise && p.amount_paise <= d.max_paise })),
        min_paise: d.min_paise, max_paise: d.max_paise, payee: { vpa: d.vpa, name: d.payee_name }, qr: d.qr,
        verification: 'Direct UPI payments are confirmed after TWA reconciles them with the bank. Receipts follow verification.',
      })
    }
    if (path === '/api/v1/donations/intents' && req.method === 'POST') {
      if (!state.donationsEnabled) return fail(res, 503, 'not_configured', 'UPI donations are not configured.')
      let body
      try { body = JSON.parse(await readBody(req)) } catch { return fail(res, 400, 'invalid_json', 'Body must be JSON.') }
      const d = state.donations
      const extra = Object.keys(body).find((k) => !['amount_paise', 'source'].includes(k))
      if (extra) return fail(res, 422, 'validation_failed', `Unknown field "${extra}".`)
      const p = body.amount_paise
      if (!Number.isSafeInteger(p)) return fail(res, 422, 'invalid_amount', 'amount_paise must be a whole number of paise.')
      if (p < d.min_paise) return fail(res, 422, 'amount_below_minimum', `The minimum UPI donation is ${inrDisplay(d.min_paise)}.`)
      if (p > d.max_paise) return fail(res, 422, 'amount_above_limit', `UPI donations here are limited to ${inrDisplay(d.max_paise)} per payment.`)
      const reference = 'TWA' + randomCode(12)
      const intent = {
        intent_id: 'di_' + crypto.randomBytes(9).toString('base64url'), reference, status: 'created', verification: 'unverified',
        amount_paise: p, amount_display: inrDisplay(p), currency: 'INR', payee: { vpa: d.vpa, name: d.payee_name },
        campaign_label: d.campaign_label, upi_uri: upiUri(d, p, reference), channel: 'upi_direct',
        created_at: new Date().toISOString(), claimed_at: null, verified_at: null, receipt: null,
        client_secret: 'cs_' + crypto.randomBytes(18).toString('base64url'), qr: d.qr,
      }
      state.intents.set(intent.intent_id, intent)
      return ok(res, intent, 201)
    }
    m = /^\/api\/v1\/donations\/intents\/(di_[A-Za-z0-9_-]+)\/claim$/.exec(path)
    if (m && req.method === 'POST') {
      const it = state.intents.get(m[1])
      if (!it || req.headers['x-client-secret'] !== it.client_secret) return fail(res, 404, 'not_found', 'Donation not found.')
      const body = JSON.parse((await readBody(req)) || '{}')
      if (!/^\d{12}$/.test(body.utr ?? '')) return fail(res, 422, 'invalid_utr', 'Enter the 12-digit UPI transaction reference (UTR) shown in your UPI app.')
      Object.assign(it, { status: 'claimed', claimed_at: new Date().toISOString(), claimed_utr: body.utr })
      const { client_secret, qr, claimed_utr, ...view } = it
      return ok(res, view)
    }
    if (path.startsWith('/api/')) return fail(res, 404, 'not_found', 'No such endpoint.')

    /* Journal pages (public/.htaccess → api/page.php) */
    if (/^\/blog\/__shell(?:\/.*)?$/.test(path)) return send(res, 403, 'Forbidden')
    if (/^\/blog\/preview\/?$/.test(path)) {
      const priv = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Referrer-Policy': 'no-referrer' }
      const p = previewFor(url.searchParams.get('token'))
      if (!p) return html(res, 403, inject(shell, '<title>Preview unavailable · TWA Chennai Journal</title><meta name="robots" content="noindex, nofollow, noarchive"/>', { view: 'preview_invalid' }), priv)
      return html(res, 200, inject(shell, articleHead(p, false, base), { view: 'article', post: p }), priv)
    }
    m = /^\/blog\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/?)$/.exec(path)
    if (m && SLUG_RE.test(m[1])) {
      if (!m[2]) return send(res, 301, '', { Location: `/blog/${m[1]}/` })
      if (m[1] === 'demo-unpublished-article') {
        return html(res, 410, inject(shell, '<title>Article no longer available · TWA Chennai Journal</title><meta name="robots" content="noindex, nofollow"/>', { view: 'gone' }), { 'X-Robots-Tag': 'noindex' })
      }
      const p = posts().find((x) => x.slug === m[1])
      if (!p) return notFound(res)
      return html(res, 200, inject(shell, articleHead(p, true, base), { view: 'article', post: p }))
    }

    /* Static export */
    const file = normalize(join(OUT, path))
    if (!file.startsWith(OUT)) return send(res, 400, 'Bad path')
    if (existsSync(file) && statSync(file).isFile()) {
      return send(res, 200, readFileSync(file), { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' })
    }
    if (existsSync(join(file, 'index.html'))) {
      if (!path.endsWith('/')) return send(res, 301, '', { Location: path + '/' + url.search })
      return html(res, 200, readFileSync(join(file, 'index.html')))
    }
    return notFound(res)
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) fail(res, 500, 'internal_error', 'Mock server error.') })
  })
  await new Promise((r) => server.listen(port, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
  return { url: base, state, close: () => new Promise((r) => server.close(r)), posts }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const s = await startMockServer({ port: Number(process.argv[2] ?? 8094) })
  console.log(`TWA mock server on ${s.url}  (journal: ${s.url}/blog/  donate: ${s.url}/donate/  preview: ${s.url}/blog/preview/?token=demo-guide)`)
}
