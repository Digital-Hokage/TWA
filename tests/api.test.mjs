// End-to-end tests for the PHP API against the built site: the journal connector (journal-kit's
// conformance suite run on TWA's site.json, plus TWA's own scoping rules) and UPI donations.
//
//   npm run build
//   PHP_BIN=/path/to/php npm run test:api        (PHP 8.0+ with pdo_sqlite)
//
// Spins up `php -S` on ./out with tests/php-router.php (mirrors the .htaccess rules),
// a throwaway private config + SQLite database in the OS temp dir, and mock credentials.
// No live payment credentials or production settings are used.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'
import { roundTripQr, parseUpi } from './helpers.mjs'
import { startPhpServer, phpSkipReason, tok, VPA } from './php-server.mjs'
import { registerConformance } from 'journal-kit/conformance'
import { KIT_VERSION } from 'journal-kit/tools/kit.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PORT = Number(process.env.TWA_TEST_PORT || 8093)
const BASE = `http://127.0.0.1:${PORT}`
const SKIP = phpSkipReason()
let T = {}
let BANK_SECRET = ''
let php

async function req(method, path, { token, body, raw, headers = {} } = {}) {
  const h = { Accept: 'application/json', ...headers }
  if (token) h.Authorization = `Bearer ${token}`
  let payload
  if (raw !== undefined) { payload = raw; h['Content-Type'] = 'application/json' }
  else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json' }
  const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual' })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* html */ }
  return { status: res.status, json, text, headers: res.headers }
}

const SITE = JSON.parse(readFileSync(join(ROOT, 'integrations/twa-journal/site.json'), 'utf8'))
const example = (n) => JSON.parse(readFileSync(join(ROOT, `public/api/schema/examples/${n}.json`), 'utf8'))
const enc = encodeURIComponent

function signedEvent(body, { source = 'bank', secret = BANK_SECRET, ts = Math.floor(Date.now() / 1000), raw } = {}) {
  const r = raw ?? JSON.stringify(body)
  const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${r}`).digest('hex')
  return req('POST', '/api/v1/payments/events', { raw: r, headers: { 'X-TWA-Event-Source': source, 'X-TWA-Timestamp': String(ts), 'X-TWA-Signature': sig } })
}

before(async () => {
  if (SKIP) return
  php = await startPhpServer({ port: PORT })
  T = php.tokens
  BANK_SECRET = php.bankSecret
})

after(() => php?.close())

const t = (name, fn) => test(name, { skip: SKIP }, fn)
const STORY = example('demo-story')
const GUIDE = example('demo-guide')
const EVENT = example('demo-event')

/* ───────────── Journal connector: the journal-kit conformance suite, on TWA's configuration ───────────── */

registerConformance({
  site: SITE,
  server: () => ({ base: BASE, tokens: T }),
  examples: { story: STORY, guide: GUIDE, event: EVENT },
  approvedHost: 'images.example.org',
  pages: true,
  skip: SKIP,
  test,
  label: 'twa',
})

/* ───────────── TWA-specific: scoping and hosting rules ───────────── */

t('journal tokens have no access to payments, and payment tokens none to the journal', async () => {
  assert.equal((await req('GET', '/api/v1/donations/admin/intents', { token: T.agent })).status, 401)
  assert.equal((await req('POST', '/api/v1/payments/reconcile', { token: T.publisher, body: { entries: [] } })).status, 401)
  assert.equal((await req('GET', '/api/v1/posts', { token: T.staff })).status, 401)
})

t('the PHP health check answers without loading any site code', async () => {
  const r = await fetch(BASE + '/api/health.php')
  assert.equal(r.status, 200)
  assert.equal(await r.text(), 'ok\n')
  assert.doesNotMatch(readFileSync(new URL('../public/api/health.php', import.meta.url), 'utf8'), /\b(?:require|include)(?:_once)?\b/)
})

t('the article shell, the kit core and the integration are never served directly', async () => {
  assert.equal((await req('GET', '/blog/__shell/')).status, 403)
  for (const p of ['/api/vendor/journal-kit/php/src/Kit.php', '/api/vendor/journal-kit/contract/contract.json', '/api/lib/journal/bootstrap.php', '/api/lib/journal/site.json']) {
    assert.equal((await req('GET', p)).status, 403, p)
  }
})

t('agents get the TWA-bound schema and contract from /api/schema/', async () => {
  const schema = await req('GET', '/api/schema/journal-post.schema.json')
  assert.equal(schema.status, 200)
  assert.equal(schema.json.properties.site_id.const, 'twa-chennai')
  assert.deepEqual(schema.json.properties.topics.items.enum, SITE.topics.map((x) => x.id))
  const oa = await req('GET', '/api/schema/journal-openapi.json')
  assert.equal(oa.json.openapi, '3.1.0')
  assert.equal(oa.json.servers[0].url, 'https://twachennai.org/api/v1')
  const c = await req('GET', '/api/schema/journal-contract.json')
  assert.equal(c.json.kit_version, KIT_VERSION)
})

/* ───────────── Donations: settings, intents, QR ───────────── */

t('public donation config exposes the approved UPI ID exactly and a scannable QR presentation', async () => {
  const r = await req('GET', '/api/v1/donations/config')
  assert.equal(r.status, 200, r.text)
  assert.equal(r.json.data.payee.vpa, VPA)
  assert.ok(r.json.data.qr.margin >= 4)
  assert.equal(r.json.data.qr.dark, '#000000')
  assert.equal(r.json.data.presets[3].upi_eligible, false, '₹1,02,000 exceeds the UPI limit')
  assert.equal(r.json.admin_tokens, undefined)
  assert.doesNotMatch(r.text, /secret|sha256/i)
})

const intents = {}
async function newIntent(paise) {
  const r = await req('POST', '/api/v1/donations/intents', { body: { amount_paise: paise, source: 'custom' } })
  assert.equal(r.status, 201, r.text)
  return r.json.data
}

t('preset amount: one server-built UPI link drives both the QR and the app button', async () => {
  const it = await newIntent(850000)
  intents.A = it
  assert.ok(it.upi_uri.startsWith(`upi://pay?pa=${VPA}&`), it.upi_uri)
  const p = parseUpi(it.upi_uri)
  assert.equal(p.pa, VPA)
  assert.equal(p.am, '8500.00')
  assert.equal(p.cu, 'INR')
  assert.equal(p.tr, it.reference)
  assert.equal(p.pn, 'THALASSEMIA WELFARE ASSOCIATION')
  assert.equal(it.amount_display, '₹8,500')
  assert.equal(it.payee.vpa, VPA)
  assert.equal(it.verification, 'unverified')
  const decoded = await roundTripQr(it.upi_uri, it.qr)
  assert.equal(decoded, it.upi_uri)
})

t('custom amount in paise is encoded exactly', async () => {
  const it = await newIntent(123456)
  assert.equal(parseUpi(it.upi_uri).am, '1234.56')
  assert.equal(it.amount_display, '₹1,234.56')
  assert.equal(parseUpi(await roundTripQr(it.upi_uri)).am, '1234.56')
})

t('amounts are validated server-side as integer paise within limits', async () => {
  const bad = [['850000', 'invalid_amount'], [850000.5, 'invalid_amount'], [0, 'amount_below_minimum'], [-100, 'amount_below_minimum'], [9999, 'amount_below_minimum'], [10000001, 'amount_above_limit']]
  for (const [amount, code] of bad) {
    const r = await req('POST', '/api/v1/donations/intents', { body: { amount_paise: amount } })
    assert.equal(r.status, 422, `${amount}`)
    assert.equal(r.json.error.code, code, `${amount}`)
  }
  const big = await req('POST', '/api/v1/donations/intents', { raw: '{"amount_paise": 100000000000000000000000}' })
  assert.equal(big.status, 422)
  const extra = await req('POST', '/api/v1/donations/intents', { body: { amount_paise: 850000, vpa: 'attacker@upi' } })
  assert.equal(extra.status, 422)
})

t('donor UTR claim is recorded as unverified and never issues a receipt', async () => {
  const it = intents.A
  assert.equal((await req('POST', `/api/v1/donations/intents/${it.intent_id}/claim`, { body: { utr: '412345678901' }, headers: { 'X-Client-Secret': 'cs_wrong' } })).status, 404)
  const bad = await req('POST', `/api/v1/donations/intents/${it.intent_id}/claim`, { body: { utr: '123' }, headers: { 'X-Client-Secret': it.client_secret } })
  assert.equal(bad.json.error.code, 'invalid_utr')
  const c = await req('POST', `/api/v1/donations/intents/${it.intent_id}/claim`, { body: { utr: '412345678901' }, headers: { 'X-Client-Secret': it.client_secret } })
  assert.equal(c.status, 200)
  assert.equal(c.json.data.status, 'claimed')
  assert.equal(c.json.data.verification, 'unverified')
  assert.equal(c.json.data.receipt, null)
})

/* ───────────── Payment events ───────────── */

const ev = (over) => ({ currency: 'INR', payee_vpa: VPA, ...over })

t('pending and cancelled events update status without marking anything paid', async () => {
  intents.B = await newIntent(250000)
  intents.C = await newIntent(500000)
  const p = await signedEvent(ev({ event_id: 'evt-B-pending', type: 'payment.pending', reference: intents.B.reference, amount_paise: 250000 }))
  assert.equal(p.status, 200, p.text)
  assert.equal(p.json.data.outcome, 'applied_pending')
  assert.equal(p.json.data.intent.status, 'pending')
  assert.equal(p.json.data.intent.verification, 'unverified')
  const c = await signedEvent(ev({ event_id: 'evt-C-cancel', type: 'payment.cancelled', reference: intents.C.reference }))
  assert.equal(c.json.data.outcome, 'applied_cancelled')
  assert.equal(c.json.data.intent.receipt, null)
})

t('verification requires the exact amount and recipient', async () => {
  const wrongAmount = await signedEvent(ev({ event_id: 'evt-A-wrong-amount', type: 'payment.verified', reference: intents.A.reference, transaction_id: 'TXN-A-0', utr: '412345678901', amount_paise: 800000 }))
  assert.equal(wrongAmount.json.data.outcome, 'rejected_amount_mismatch')
  assert.equal(wrongAmount.json.data.intent.verification, 'unverified')
  const wrongPayee = await signedEvent(ev({ event_id: 'evt-A-wrong-payee', type: 'payment.verified', reference: intents.A.reference, transaction_id: 'TXN-A-0', amount_paise: 850000, payee_vpa: 'someone@okaxis' }))
  assert.equal(wrongPayee.json.data.outcome, 'rejected_payee_mismatch')
})

let firstReceipt
t('a verified event marks the donation paid and issues exactly one receipt; duplicates are idempotent', async () => {
  const body = ev({ event_id: 'evt-A-ok', type: 'payment.verified', reference: intents.A.reference, transaction_id: 'TXN-A-1', utr: '412345678901', amount_paise: 850000 })
  const v = await signedEvent(body)
  assert.equal(v.json.data.outcome, 'verified')
  assert.equal(v.json.data.intent.verification, 'verified')
  firstReceipt = v.json.data.intent.receipt.receipt_no
  assert.match(firstReceipt, /^TWA\/UPI\/\d{4}-\d{2}\/000001$/)
  const dup = await signedEvent(body)
  assert.equal(dup.status, 200)
  assert.equal(dup.json.data.duplicate, true)
  assert.equal(dup.json.data.outcome, 'verified')
  assert.equal(dup.json.data.intent.receipt.receipt_no, firstReceipt)
  const conflict = await signedEvent({ ...body, amount_paise: 1 })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.json.error.code, 'event_conflict')
})

t('later events cannot undo a verification, reuse a transaction, or create a second receipt', async () => {
  const failed = await signedEvent(ev({ event_id: 'evt-A-failed-late', type: 'payment.failed', reference: intents.A.reference }))
  assert.equal(failed.json.data.outcome, 'ignored_after_verification')
  assert.equal(failed.json.data.intent.verification, 'verified')
  const reuse = await signedEvent(ev({ event_id: 'evt-B-reuse', type: 'payment.verified', reference: intents.B.reference, transaction_id: 'TXN-A-1', amount_paise: 250000 }))
  assert.equal(reuse.json.data.outcome, 'rejected_transaction_reused')
  const second = await signedEvent(ev({ event_id: 'evt-A-second', type: 'payment.verified', reference: intents.A.reference, transaction_id: 'TXN-A-2', amount_paise: 850000 }))
  assert.equal(second.json.data.outcome, 'flagged_second_payment')
  assert.equal(second.json.data.intent.receipt.receipt_no, firstReceipt)
  const late = await signedEvent(ev({ event_id: 'evt-C-paid-after-cancel', type: 'payment.verified', reference: intents.C.reference, transaction_id: 'TXN-C-1', amount_paise: 500000 }))
  assert.equal(late.json.data.outcome, 'verified', 'money received after a cancel is still recorded')
})

t('events need a valid, fresh signature from a configured source', async () => {
  const body = ev({ event_id: 'evt-sig', type: 'payment.verified', reference: intents.B.reference, transaction_id: 'TXN-B-1', amount_paise: 250000 })
  assert.equal((await signedEvent(body, { secret: 'x'.repeat(64) })).json.error.code, 'invalid_signature')
  assert.equal((await signedEvent(body, { ts: Math.floor(Date.now() / 1000) - 1000 })).json.error.code, 'stale_signature')
  assert.equal((await signedEvent(body, { source: 'unknown' })).json.error.code, 'unknown_source')
  const noAmount = await signedEvent(ev({ event_id: 'evt-no-amount', type: 'payment.pending', reference: intents.B.reference }))
  assert.equal(noAmount.status, 422)
})

t('staff bank-statement import verifies matching credits once and rejects mismatches', async () => {
  const D = await newIntent(300000)
  await req('POST', `/api/v1/donations/intents/${D.intent_id}/claim`, { body: { utr: '498765432101' }, headers: { 'X-Client-Secret': D.client_secret } })
  const E = await newIntent(200000)
  await req('POST', `/api/v1/donations/intents/${E.intent_id}/claim`, { body: { utr: '555555555555' }, headers: { 'X-Client-Secret': E.client_secret } })
  const F = await newIntent(150000)
  const entries = [
    { utr: '498765432101', amount_paise: 300000 },
    { utr: '555555555555', amount_paise: 100000 },
    { utr: '611111111111', amount_paise: 150000, remark: `UPI/${F.reference}/donation` },
    { utr: 'not-a-utr', amount_paise: 100 },
  ]
  const r = await req('POST', '/api/v1/payments/reconcile', { token: T.staff, body: { statement_ref: 'TEST-STATEMENT', entries } })
  assert.equal(r.status, 200, r.text)
  const out = r.json.data.results.map((x) => x.outcome)
  assert.deepEqual(out, ['verified', 'rejected_amount_mismatch', 'verified', 'invalid'])
  const again = await req('POST', '/api/v1/payments/reconcile', { token: T.staff, body: { statement_ref: 'TEST-STATEMENT', entries: entries.slice(0, 1) } })
  assert.equal(again.json.data.results[0].duplicate, true)
  const list = await req('GET', '/api/v1/donations/admin/intents', { token: T.staff })
  const verified = list.json.data.intents.filter((i) => i.verification === 'verified')
  assert.ok(verified.every((i) => i.receipt && i.receipt.receipt_no))
  assert.equal(new Set(verified.map((i) => i.receipt.receipt_no)).size, verified.length, 'receipt numbers are unique')
})
