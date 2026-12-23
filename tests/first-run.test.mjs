// First-run setup (public/api/lib/first-run.php): on the live site the API creates twa-private/
// next to the web root by itself, once, and nowhere else. Runs on throwaway copies of out/api in
// the OS temp dir, with test-only credentials.
//
//   npm run build && PHP_BIN=/path/to/php node --test tests/first-run.test.mjs
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { roundTripQr, parseUpi } from './helpers.mjs'
import { PHP, phpSkipReason, sha, tok, VPA } from './php-server.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SKIP = phpSkipReason() || (!existsSync(join(ROOT, 'out/api/lib/first-run/claims.json')) && 'run `npm run build` first')
const EMAIL = 'first-admin@example.test'
const OTP = 'Tt7mQ-x3tRw-9bNcz-H2vLe'
const STAFF = tok('staff')
let port = Number(process.env.TWA_FIRSTRUN_PORT || 8101)
const cleanups = []
after(async () => { for (const c of cleanups.reverse()) await c() })
const t = (name, fn) => test(name, { skip: SKIP }, fn)

/** A copy of the deployed API in <tmp>/<webRoot>, served without TWA_PRIVATE_DIR like on the host. */
async function site({ webRoot = 'twachennai.org/public_html', expires = '2099-01-01', prepare } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'twa-firstrun-'))
  const root = join(base, webRoot)
  mkdirSync(root, { recursive: true })
  cpSync(join(ROOT, 'out/api'), join(root, 'api'), { recursive: true })
  const claims = JSON.stringify({ first_admin: { claim_sha256: sha(`${EMAIL}\n${OTP}`), expires }, staff_accounts_sha256: sha(STAFF) })
  const templates = join(root, 'api/lib/first-run')
  writeFileSync(join(templates, 'claims.json'), claims)
  const manifest = JSON.parse(readFileSync(join(templates, 'manifest.json'), 'utf8'))
  writeFileSync(join(templates, 'manifest.json'), JSON.stringify({ ...manifest, 'claims.json': sha(claims) }))
  const priv = join(root, '..', 'twa-private')
  prepare?.(priv, templates)
  const env = { ...process.env }
  delete env.TWA_PRIVATE_DIR
  const p = port++
  const server = spawn(PHP, ['-S', `127.0.0.1:${p}`, '-t', root, join(ROOT, 'tests/php-router.php')], { env, stdio: 'ignore' })
  cleanups.push(async () => {
    const gone = new Promise((r) => server.once('exit', r))
    server.kill()
    await gone
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })
  const call = (method, path, { host = 'twachennai.org', token, body } = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body)
    const headers = { Host: host, 'X-Forwarded-Proto': 'https', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) }
    const r = request({ host: '127.0.0.1', port: p, path: `/api/v1${path}`, method, headers }, (res) => {
      let text = ''
      res.setEncoding('utf8').on('data', (d) => { text += d }).on('end', () => resolve({ status: res.statusCode, text, json: JSON.parse(text) }))
    })
    r.on('error', reject)
    r.end(data)
  })
  for (let i = 0; ; i++) {
    try { await call('GET', '', { host: 'localhost' }); break } catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 100)) }
  }
  return { call, priv, parent: join(root, '..') }
}

const refused = (r, reason) => {
  assert.equal(r.status, 503, r.text)
  assert.equal(r.json.error.code, 'not_configured')
  assert.equal(r.json.error.setup, reason)
}

t('the live site sets itself up once: UPI, Journal and the first admin work, and later edits are kept', async () => {
  const s = await site()
  refused(await s.call('GET', '/donations/config', { host: 'preview.example.test' }), 'other_host')
  assert.ok(!existsSync(s.priv), 'nothing is created for another host name')

  const c = await s.call('GET', '/donations/config')
  assert.equal(c.status, 200, c.text)
  assert.equal(c.json.data.payee.vpa, VPA)
  assert.deepEqual(readdirSync(s.priv).filter((f) => !f.startsWith('twa.sqlite')).sort(), ['.htaccess', 'donations.php', 'journal.php', 'site.php'])
  assert.ok(!readdirSync(s.parent).some((f) => f.includes('.tmp-')), 'no temporary folder left behind')
  assert.match(readFileSync(join(s.priv, 'journal.php'), 'utf8'), /'preview_secret' => '[0-9a-f]{64}'/)

  // A donation link and its QR for the exact amount.
  const i = await s.call('POST', '/donations/intents', { body: { amount_paise: 850000 } })
  assert.equal(i.status, 201, i.text)
  const q = parseUpi(await roundTripQr(i.json.data.upi_uri))
  assert.deepEqual([q.pa, q.am, q.cu, q.tr], [VPA, '8500.00', 'INR', i.json.data.reference])
  assert.equal((await s.call('GET', '/donations/admin/intents', { token: STAFF })).json.data.intents.length, 1)

  // The Journal is up and empty.
  const posts = await s.call('GET', '/public/posts')
  assert.equal(posts.status, 200, posts.text)

  // First admin: the right email and one-time password together, once.
  const signIn = (email, password) => s.call('POST', '/session', { body: { email, password } })
  assert.equal((await signIn(EMAIL, 'wrong-password-value')).status, 401)
  assert.equal((await signIn('someone-else@example.test', OTP)).status, 401)
  const a = await signIn(EMAIL.toUpperCase(), OTP)
  assert.equal(a.status, 200, a.text)
  assert.deepEqual([a.json.data.user.role, a.json.data.user.must_change_password], ['admin', true])
  const token = a.json.data.token
  assert.equal((await s.call('GET', '/users', { token })).status, 403, 'nothing works before a new password is chosen')
  const n = await s.call('POST', '/session/password', { token, body: { current_password: OTP, new_password: 'saffron window bridge 8' } })
  assert.equal(n.status, 200, n.text)
  assert.equal((await signIn(EMAIL, OTP)).status, 401, 'the one-time password is spent')
  const users = await s.call('GET', '/users', { token: n.json.data.token })
  assert.equal(users.json.data.users.length, 1)
  const conns = await s.call('GET', '/connections', { token: n.json.data.token })
  assert.deepEqual(conns.json.data.credentials, [], 'template placeholders are not shown as connections')

  // Staff edits survive.
  const file = join(s.priv, 'donations.php')
  writeFileSync(file, readFileSync(file, 'utf8').replace("'min_paise' => 10000,", "'min_paise' => 20000,"))
  await new Promise((r) => setTimeout(r, 2200)) // opcache may hold a file for 2 seconds
  assert.equal((await s.call('GET', '/donations/config')).json.data.min_paise, 20000)
})

t('an expired first-admin claim does not work', async () => {
  const s = await site({ expires: '2020-01-01' })
  assert.equal((await s.call('POST', '/session', { body: { email: EMAIL, password: OTP } })).status, 401)
})

t('an existing private folder is never touched', async () => {
  const s = await site({ prepare: (priv) => { mkdirSync(priv); writeFileSync(join(priv, 'note.txt'), 'staff file') } })
  refused(await s.call('GET', '/donations/config'), 'folder_exists')
  assert.deepEqual(readdirSync(s.priv), ['note.txt'])
})

t('nothing is written where the web server could serve it', async () => {
  const s = await site({ webRoot: 'public_html/twachennai.org' })
  refused(await s.call('GET', '/donations/config'), 'parent_is_public')
  assert.ok(!existsSync(s.priv))
})

t('a half-uploaded template is never used; setup completes once the upload has', async () => {
  let file, whole
  const s = await site({ prepare: (_, templates) => { file = join(templates, 'donations.php'); whole = readFileSync(file); writeFileSync(file, whole.subarray(0, 900)) } })
  refused(await s.call('GET', '/donations/config'), 'templates_incomplete')
  assert.ok(!existsSync(s.priv))
  writeFileSync(file, whole)
  assert.equal((await s.call('GET', '/donations/config')).status, 200)
})

test('the committed claims hold digests only', () => {
  const claims = JSON.parse(readFileSync(join(ROOT, 'deploy/twa-private.example/claims.json'), 'utf8'))
  assert.deepEqual(Object.keys(claims).sort(), ['first_admin', 'staff_accounts_sha256'])
  assert.deepEqual(Object.keys(claims.first_admin).sort(), ['claim_sha256', 'expires'])
  for (const d of [claims.first_admin.claim_sha256, claims.staff_accounts_sha256]) assert.match(d, /^[0-9a-f]{64}$/)
})
