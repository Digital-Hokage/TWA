// Blog Admin back end on the real PHP API (journal-kit 1.1 + TWA's SQLite adapter):
// staff accounts (one-time passwords, forced change, lockout, roles, self-protection, sign-out),
// the activity log, connection status, sanitised image uploads, and the BillBase Blog Portal
// simulated as a site-scoped publisher working on the same posts as the desk.
// Throwaway database, mock tokens and example.test addresses only.
//
//   npm run build && PHP_BIN=/path/to/php npm run test:admin
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { startPhpServer, phpSkipReason } from './php-server.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PORT = Number(process.env.TWA_ADMIN_PORT || 8099)
const SKIP = phpSkipReason()
const t = (name, fn) => test(name, { skip: SKIP }, fn)
let php
const uploaded = []
// The first admin, configured the no-SSH way: scripts/twa-secrets.mjs admin → journal.php.
let BOOT = null

before(async () => {
  if (SKIP) return
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/twa-secrets.mjs'), 'admin', 'Founder@Example.test', 'Farah Founder'], { encoding: 'utf8' })
  BOOT = { hash: /'password_hash' => '([^']+)'/.exec(r.stdout)?.[1], otp: /\n {2}([A-Za-z0-9]{5}(?:-[A-Za-z0-9]{5}){3})\n/.exec(r.stdout)?.[1] }
  php = await startPhpServer({ port: PORT, journal: { accounts: { session_ttl_seconds: 3600, bootstrap_admins: [{ email: 'founder@example.test', name: 'Farah Founder', password_hash: BOOT.hash }] } } })
})
after(() => {
  for (const src of uploaded) rmSync(join(ROOT, 'out', src), { force: true })
  php?.close()
})

async function call(method, path, { token, body, raw, type } = {}) {
  const h = { Accept: 'application/json' }
  if (token) h.Authorization = `Bearer ${token}`
  let payload
  if (raw !== undefined) { payload = raw; h['Content-Type'] = type }
  else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json' }
  const res = await fetch(php.base + '/api/v1' + path, { method, headers: h, body: payload })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  return { status: res.status, json, text }
}
const expectError = (r, code, status) => {
  assert.equal(r.json?.ok, false, `${code}: ${r.text.slice(0, 300)}`)
  assert.equal(r.json.error.code, code, r.text.slice(0, 300))
  if (status) assert.equal(r.status, status)
}

/** Sign in with a one-time password and set a real one; returns the new session token. */
async function firstSignIn(email, otp, password) {
  const s = await call('POST', '/session', { body: { email, password: otp } })
  assert.equal(s.status, 200, s.text)
  assert.equal(s.json.data.user.must_change_password, true)
  const c = await call('POST', '/session/password', { token: s.json.data.token, body: { current_password: otp, new_password: password } })
  assert.equal(c.status, 200, c.text)
  return c.json.data.token
}

const S = {} // shared state across the ordered tests

/* ───────────── Accounts ───────────── */

t('sign-in: empty probe is 422 (accounts exist); unknown people get the same 401 as wrong passwords', async () => {
  expectError(await call('POST', '/session', { body: {} }), 'validation_failed', 422)
  expectError(await call('POST', '/session', { body: { email: 'nobody@example.test', password: 'whatever-password' } }), 'invalid_credentials', 401)
  expectError(await call('GET', '/session'), 'unauthorized', 401)
})

t('a one-time password signs in but only allows choosing a password', async () => {
  S.adminOtp = php.addStaff('admin@example.test', 'Asha Admin', 'admin')
  assert.match(S.adminOtp, /^[A-Za-z0-9]{5}(-[A-Za-z0-9]{5}){3}$/)
  const s = await call('POST', '/session', { body: { email: 'ADMIN@example.test ', password: S.adminOtp } })
  assert.equal(s.status, 200, s.text)
  assert.match(s.json.data.token, /^jks_/)
  const otpSession = s.json.data.token
  expectError(await call('GET', '/capabilities', { token: otpSession }), 'password_change_required', 403)
  expectError(await call('GET', '/posts', { token: otpSession }), 'password_change_required', 403)
  const who = await call('GET', '/session', { token: otpSession })
  assert.equal(who.json.data.user.must_change_password, true)

  // Weak choices are refused with field messages.
  for (const bad of ['short-pw', 'admin-and-more-text', 'aaaaaaaaaaaaaaab']) {
    const r = await call('POST', '/session/password', { token: otpSession, body: { current_password: S.adminOtp, new_password: bad } })
    expectError(r, 'validation_failed', 422)
    assert.equal(r.json.error.fields[0].path, '$.new_password')
  }
  expectError(await call('POST', '/session/password', { token: otpSession, body: { current_password: 'wrong', new_password: 'kettle harbour violet 7' } }), 'validation_failed', 422)

  const c = await call('POST', '/session/password', { token: otpSession, body: { current_password: S.adminOtp, new_password: 'kettle harbour violet 7' } })
  assert.equal(c.status, 200, c.text)
  S.admin = c.json.data.token
  expectError(await call('GET', '/capabilities', { token: otpSession }), 'unauthorized', 401) // old sessions end
  const caps = await call('GET', '/capabilities', { token: S.admin })
  assert.equal(caps.status, 200, caps.text)
  assert.equal(caps.json.data.caller.role, 'admin')
  assert.equal(caps.json.data.caller.via, 'session')
  assert.equal(caps.json.data.caller.name, 'Asha Admin')
  assert.equal(caps.json.data.caller.actor, 'staff:asha-admin')
  assert.ok(caps.json.data.caller.permissions.includes('users.manage'))
  assert.equal(caps.json.data.accounts, true)
  assert.deepEqual(caps.json.data.uploads.extensions.sort(), ['jpeg', 'jpg', 'png', 'webp'])
  expectError(await call('POST', '/session', { body: { email: 'admin@example.test', password: S.adminOtp } }), 'invalid_credentials', 401)
})

t('admins add people with one-time passwords; roles limit what each person can do', async () => {
  const add = await call('POST', '/users', { token: S.admin, body: { email: 'editor@example.test', name: 'Esha Editor', role: 'editor' } })
  assert.equal(add.status, 201, add.text)
  assert.equal(add.json.data.user.must_change_password, true)
  assert.equal(add.json.data.user.password_hash, undefined, 'hashes never leave the server')
  S.editorId = add.json.data.user.id
  expectError(await call('POST', '/users', { token: S.admin, body: { email: 'Editor@Example.test', name: 'Someone Else', role: 'editor' } }), 'user_exists', 409)
  expectError(await call('POST', '/users', { token: S.admin, body: { email: 'not-an-email', name: 'X Y', role: 'editor' } }), 'validation_failed', 422)
  expectError(await call('POST', '/users', { token: S.admin, body: { email: 'agent@example.test', name: 'An Agent', role: 'agent' } }), 'validation_failed', 422)
  S.editor = await firstSignIn('editor@example.test', add.json.data.one_time_password, 'copper lantern meadow 3')

  const pub = await call('POST', '/users', { token: S.admin, body: { email: 'publisher@example.test', name: 'Priya Publisher', role: 'publisher' } })
  S.publisher = await firstSignIn('publisher@example.test', pub.json.data.one_time_password, 'silver orchard ferry 9')

  expectError(await call('GET', '/users', { token: S.editor }), 'forbidden', 403)
  expectError(await call('POST', '/users', { token: S.publisher, body: { email: 'x@example.test', name: 'X Y', role: 'admin' } }), 'forbidden', 403)
  expectError(await call('GET', '/users', { token: php.tokens.agent }), 'forbidden', 403)
  expectError(await call('POST', '/session/password', { token: php.tokens.editor, body: { current_password: 'a', new_password: 'b' } }), 'forbidden', 403)
  const list = await call('GET', '/users', { token: S.admin })
  assert.deepEqual(list.json.data.users.map((u) => u.role).sort(), ['admin', 'editor', 'publisher'])
  assert.deepEqual(list.json.data.roles, ['admin', 'publisher', 'editor'])
  assert.ok(!list.text.includes('password_hash') && !list.text.includes('$2y$'))
})

t('admins cannot lock themselves out; disabling or demoting someone signs them out', async () => {
  expectError(await call('PUT', '/users/asha-admin', { token: S.admin, body: { role: 'editor' } }), 'forbidden', 403)
  expectError(await call('PUT', '/users/asha-admin', { token: S.admin, body: { disabled: true } }), 'forbidden', 403)

  const off = await call('PUT', `/users/${S.editorId}`, { token: S.admin, body: { disabled: true } })
  assert.equal(off.json.data.user.disabled, true)
  expectError(await call('GET', '/capabilities', { token: S.editor }), 'unauthorized', 401)
  expectError(await call('POST', '/session', { body: { email: 'editor@example.test', password: 'copper lantern meadow 3' } }), 'invalid_credentials', 401)
  await call('PUT', `/users/${S.editorId}`, { token: S.admin, body: { disabled: false } })

  const reset = await call('POST', `/users/${S.editorId}/reset-password`, { token: S.admin })
  assert.equal(reset.status, 200, reset.text)
  expectError(await call('POST', '/session', { body: { email: 'editor@example.test', password: 'copper lantern meadow 3' } }), 'invalid_credentials', 401)
  S.editor = await firstSignIn('editor@example.test', reset.json.data.one_time_password, 'copper lantern meadow 4')
  assert.equal((await call('GET', '/capabilities', { token: S.editor })).json.data.caller.role, 'editor')
})

t('signing out ends the session', async () => {
  const s = await call('POST', '/session', { body: { email: 'publisher@example.test', password: 'silver orchard ferry 9' } })
  const tok = s.json.data.token
  assert.equal((await call('GET', '/capabilities', { token: tok })).status, 200)
  assert.equal((await call('DELETE', '/session', { token: tok })).json.data.signed_out, true)
  expectError(await call('GET', '/capabilities', { token: tok }), 'unauthorized', 401)
  assert.equal((await call('GET', '/capabilities', { token: S.publisher })).status, 200, 'other sessions stay signed in')
})

t('Blog Admin sessions, even an admin\'s, have no access to donation records or payment settings', async () => {
  for (const token of [S.admin, S.publisher, php.tokens.portal]) {
    assert.equal((await call('GET', '/donations/admin/intents', { token })).status, 401)
    assert.equal((await call('POST', '/payments/reconcile', { token, body: { entries: [] } })).status, 401)
  }
  const caps = await call('GET', '/capabilities', { token: S.admin })
  assert.ok(!JSON.stringify(caps.json).toLowerCase().includes('upi'), 'no payment details in the journal API')
})

t('five failed sign-ins lock the account for the window (429); a correct password does not bypass it', async () => {
  const otp = php.addStaff('locked@example.test', 'Lena Locked', 'editor')
  for (let i = 0; i < 5; i++) expectError(await call('POST', '/session', { body: { email: 'locked@example.test', password: `wrong-${i}-password` } }), 'invalid_credentials', 401)
  const r = await call('POST', '/session', { body: { email: 'locked@example.test', password: otp } })
  expectError(r, 'rate_limited', 429)
  assert.ok(r.json.error.retry_after_seconds > 0)
})

t('bootstrap admin from twa-secrets.mjs: first sign-in creates the account, which must set a password', async () => {
  assert.match(BOOT.hash ?? '', /^\$2[aby]\$10\$/)
  assert.ok(BOOT.otp)
  expectError(await call('POST', '/session', { body: { email: 'founder@example.test', password: 'not-the-otp-value' } }), 'invalid_credentials', 401)
  const s = await call('POST', '/session', { body: { email: 'founder@example.test', password: BOOT.otp } })
  assert.equal(s.status, 200, s.text)
  assert.equal(s.json.data.user.role, 'admin')
  assert.equal(s.json.data.user.created_by, 'bootstrap')
  assert.equal(s.json.data.user.must_change_password, true)
  const c = await call('POST', '/session/password', { token: s.json.data.token, body: { current_password: BOOT.otp, new_password: 'saffron window bridge 8' } })
  assert.equal(c.status, 200, c.text)
  // The config entry no longer works once the account has its own password.
  expectError(await call('POST', '/session', { body: { email: 'founder@example.test', password: BOOT.otp } }), 'invalid_credentials', 401)
  assert.equal((await call('POST', '/session', { body: { email: 'founder@example.test', password: 'saffron window bridge 8' } })).status, 200)
})

/* ───────────── Activity and connections ───────────── */

t('the activity log names who did what; only staff with audit.read see it', async () => {
  const a = await call('GET', '/audit?limit=200', { token: S.admin })
  assert.equal(a.status, 200, a.text)
  const actions = a.json.data.entries.map((e) => e.action)
  for (const x of ['session.sign_in', 'user.password_change', 'user.create', 'user.update', 'user.password_reset', 'session.sign_out', 'session.sign_in_failed']) assert.ok(actions.includes(x), `logged ${x}`)
  const create = a.json.data.entries.find((e) => e.action === 'user.create' && e.actor_id === 'staff:asha-admin')
  assert.equal(create.actor_name, 'Asha Admin')
  expectError(await call('GET', '/audit', { token: php.tokens.agent }), 'forbidden', 403)
  assert.ok(!a.text.includes('jks_'), 'session tokens are never logged')
})

t('connections list site-scoped credentials and when each last called, never the secrets', async () => {
  await call('GET', '/capabilities', { token: php.tokens.portal })
  const c = await call('GET', '/connections', { token: S.publisher })
  assert.equal(c.status, 200, c.text)
  assert.equal(c.json.data.site_id, 'twa-chennai')
  const portal = c.json.data.credentials.find((x) => x.actor === 'portal:billbase-test')
  assert.equal(portal.kind, 'portal')
  assert.equal(portal.role, 'publisher')
  assert.equal(portal.site_scoped, true)
  assert.equal(portal.label, 'BillBase Blog Portal (test)')
  assert.ok(portal.last_seen_at, 'portal activity recorded')
  assert.equal(c.json.data.credentials.find((x) => x.actor === 'agent:muse').kind, 'agent')
  for (const secret of Object.values(php.tokens)) assert.ok(!c.text.includes(secret))
  assert.ok(!c.text.includes('sha256'))
  expectError(await call('GET', '/connections', { token: S.editor }), 'forbidden', 403)
})

/* ───────────── Uploads ───────────── */

const MARKER = 'SECRET-GPS-12.9716N-80.2209E'
function jpegWithExif() {
  const jpeg = readFileSync(join(ROOT, 'public/images/logo.jpeg'))
  const desc = Buffer.from(MARKER + '\0')
  const tiff = Buffer.alloc(38)
  tiff.write('MM', 0, 'latin1'); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4)
  tiff.writeUInt16BE(2, 8)
  tiff.writeUInt16BE(0x010e, 10); tiff.writeUInt16BE(2, 12); tiff.writeUInt32BE(desc.length, 14); tiff.writeUInt32BE(38, 18) // ImageDescription
  tiff.writeUInt16BE(0x0112, 22); tiff.writeUInt16BE(3, 24); tiff.writeUInt32BE(1, 26); tiff.writeUInt16BE(6, 30)          // Orientation = 6
  tiff.writeUInt32BE(0, 34)
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, desc])
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 255]), payload])
  const comment = Buffer.from(`Camera owner ${MARKER}`)
  const com = Buffer.concat([Buffer.from([0xff, 0xfe, (comment.length + 2) >> 8, (comment.length + 2) & 255]), comment])
  return Buffer.concat([jpeg.subarray(0, 2), app1, com, jpeg.subarray(2)])
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]) }
function pngWithText() {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(3, 4); ihdr[8] = 8; ihdr[9] = 2
  const rows = Buffer.alloc(3 * (1 + 4 * 3), 0x7f); for (let y = 0; y < 3; y++) rows[y * 13] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('tEXt', Buffer.from(`Comment\0${MARKER}`, 'latin1')), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

t('uploads strip location and camera metadata, keep orientation, and land in the site media folder', async () => {
  const j = await call('POST', '/media?filename=' + encodeURIComponent('family photo.jpg'), { token: S.editor, raw: jpegWithExif(), type: 'image/jpeg' })
  assert.equal(j.status, 201, j.text)
  const up = j.json.data.upload
  uploaded.push(up.src)
  assert.match(up.src, /^\/journal-media\/uploads\/\d{4}\/\d{2}\/[0-9a-f]{18}\.jpg$/)
  assert.ok(up.width > 0 && up.height > 0)
  const stored = Buffer.from(await (await fetch(php.base + up.src)).arrayBuffer())
  assert.equal(stored.subarray(0, 2).toString('hex'), 'ffd8')
  assert.equal(stored.indexOf(MARKER), -1, 'EXIF description and comment removed')
  assert.equal(stored.subarray(2, 4).toString('hex'), 'ffe1', 'orientation EXIF straight after SOI')
  assert.ok(stored.subarray(0, 40).includes(Buffer.from([0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06])), 'orientation 6 kept')

  const p = await call('POST', '/media?filename=chart.png', { token: S.editor, raw: pngWithText(), type: 'image/png' })
  assert.equal(p.status, 201, p.text)
  uploaded.push(p.json.data.upload.src)
  assert.deepEqual([p.json.data.upload.width, p.json.data.upload.height], [4, 3])
  const png = Buffer.from(await (await fetch(php.base + p.json.data.upload.src)).arrayBuffer())
  assert.equal(png.indexOf(MARKER), -1, 'PNG text chunk removed')

  const lib = await call('GET', '/media', { token: S.editor })
  assert.deepEqual(lib.json.data.uploads.map((u) => u.src).sort(), [...uploaded].sort())
  assert.equal(lib.json.data.uploads.find((u) => u.src === up.src).original_name, 'family photo.jpg')
  const log = await call('GET', '/audit?limit=50', { token: S.admin })
  assert.ok(log.json.data.entries.some((e) => e.action === 'media.upload' && e.subject === up.src && e.actor_name === 'Esha Editor'))
})

t('uploads refuse disguised files, wrong types and agents', async () => {
  expectError(await call('POST', '/media', { token: S.editor, raw: jpegWithExif(), type: 'image/png' }), 'unsupported_media_type', 415)
  expectError(await call('POST', '/media', { token: S.editor, raw: Buffer.from('<html><script>alert(1)</script></html>'), type: 'image/jpeg' }), 'unsupported_media_type', 415)
  expectError(await call('POST', '/media', { token: S.editor, raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), type: 'image/svg+xml' }), 'unsupported_media_type', 415)
  expectError(await call('POST', '/media', { token: S.editor, raw: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF')]), type: 'image/jpeg' }), 'validation_failed', 422)
  expectError(await call('POST', '/media', { token: php.tokens.agent, raw: pngWithText(), type: 'image/png' }), 'forbidden', 403)
  const guard = await fetch(php.base + '/journal-media/uploads/.htaccess')
  assert.notEqual(guard.status, 200, 'upload guard file is not served')
})

/* ───────────── BillBase Blog Portal (simulated) and the desk on one record ───────────── */

const story = JSON.parse(readFileSync(join(ROOT, 'public/api/schema/examples/demo-story.json'), 'utf8'))
const PORTAL_POST = { ...story, external_post_id: 'billbase:twa-post-0001', slug: 'portal-sync-check', title: 'Portal sync check' }
delete PORTAL_POST.submitted_by

t('portal: site-scoped publisher; a retried create returns the same post; the desk sees who sent it', async () => {
  const caps = await call('GET', '/capabilities', { token: php.tokens.portal })
  assert.equal(caps.json.data.caller.role, 'publisher')
  assert.equal(caps.json.data.caller.name, 'BillBase Blog Portal (test)')
  assert.equal(caps.json.data.site_id, 'twa-chennai')
  assert.ok(caps.json.data.schema_versions.length > 0)
  const a = await call('POST', '/posts', { token: php.tokens.portal, body: PORTAL_POST })
  assert.equal(a.status, 201, a.text)
  const b = await call('POST', '/posts', { token: php.tokens.portal, body: PORTAL_POST })
  assert.equal(b.json.data.idempotent_replay, true)
  const seen = await call('GET', `/posts/${encodeURIComponent(PORTAL_POST.external_post_id)}`, { token: S.editor })
  assert.equal(seen.json.data.latest_revision, 1)
  assert.equal(seen.json.data.created_by_name, 'BillBase Blog Portal (test)')
  expectError(await call('POST', '/posts', { token: php.tokens.portal, body: { ...PORTAL_POST, external_post_id: 'billbase:other-site', site_id: 'karigar-erp' } }), 'site_mismatch')
})

t('portal and desk edit the same record: stale edits are refused, retries are idempotent', async () => {
  const id = encodeURIComponent(PORTAL_POST.external_post_id)
  const deskEdit = await call('PUT', `/posts/${id}`, { token: S.editor, body: { ...PORTAL_POST, dek: 'Edited in the TWA desk.', base_revision: 1 } })
  assert.equal(deskEdit.json.data.revision, 2, deskEdit.text)
  const stale = await call('PUT', `/posts/${id}`, { token: php.tokens.portal, body: { ...PORTAL_POST, dek: 'Edited in BillBase.', base_revision: 1 } })
  expectError(stale, 'stale_revision', 409)
  assert.equal(stale.json.error.current_revision, 2)
  assert.equal(stale.json.error.current_revision_by, 'staff:esha-editor')
  const portalEdit = await call('PUT', `/posts/${id}`, { token: php.tokens.portal, body: { ...PORTAL_POST, dek: 'Edited in BillBase after reading the desk change.', base_revision: 2 } })
  assert.equal(portalEdit.json.data.revision, 3)
  const retry = await call('PUT', `/posts/${id}`, { token: php.tokens.portal, body: { ...PORTAL_POST, dek: 'Edited in BillBase after reading the desk change.', base_revision: 2 } })
  assert.equal(retry.json.data.idempotent_replay, true)
  assert.equal(retry.json.data.revision, 3)
  const hist = await call('GET', `/posts/${id}`, { token: S.publisher })
  assert.deepEqual(hist.json.data.revisions.map((r) => r.actor_name), ['BillBase Blog Portal (test)', 'Esha Editor', 'BillBase Blog Portal (test)'])
})

t('publishing from either side; unpublishing from the desk shows in the portal', async () => {
  const id = encodeURIComponent(PORTAL_POST.external_post_id)
  const pub = await call('POST', `/posts/${id}/publish`, { token: php.tokens.portal, body: { revision: 3 } })
  assert.equal(pub.status, 200, pub.text)
  assert.equal((await call('GET', `/public/posts/${PORTAL_POST.slug}`)).status, 200)
  // A desk edit while published leaves the live revision in place.
  await call('PUT', `/posts/${id}`, { token: S.editor, body: { ...PORTAL_POST, title: 'Portal sync check (revised)', base_revision: 3 } })
  assert.equal((await call('GET', `/public/posts/${PORTAL_POST.slug}`)).json.data.post.title, 'Portal sync check')
  const un = await call('POST', `/posts/${id}/unpublish`, { token: S.publisher, body: { reason: 'Desk test' } })
  assert.equal(un.status, 200, un.text)
  const portalView = await call('GET', `/posts/${id}`, { token: php.tokens.portal })
  assert.equal(portalView.json.data.status, 'unpublished')
  expectError(await call('GET', `/public/posts/${PORTAL_POST.slug}`), 'gone', 410)
  const log = await call('GET', `/audit?post=${id}`, { token: S.admin })
  const who = log.json.data.entries.map((e) => `${e.action}:${e.actor_name}`)
  assert.ok(who.includes('post.publish:BillBase Blog Portal (test)'), JSON.stringify(who))
  assert.ok(who.includes('post.unpublish:Priya Publisher'), JSON.stringify(who))
})

t('agent-written health content still needs a human review before the portal can publish it', async () => {
  const guide = JSON.parse(readFileSync(join(ROOT, 'public/api/schema/examples/demo-guide.json'), 'utf8'))
  const draft = { ...guide, external_post_id: 'muse:health-guide-check', slug: 'health-guide-check' }
  assert.equal((await call('POST', '/posts', { token: php.tokens.agent, body: draft })).status, 201)
  const id = encodeURIComponent(draft.external_post_id)
  expectError(await call('POST', `/posts/${id}/publish`, { token: php.tokens.portal, body: { revision: 1 } }), 'review_required', 409)
  const rv = await call('POST', `/posts/${id}/review`, { token: S.editor, body: { revision: 1, decision: 'approved', reviewer: { name: 'Esha Editor', credentials: 'Editor (test)' } } })
  assert.equal(rv.status, 200, rv.text)
  const pub = await call('POST', `/posts/${id}/publish`, { token: php.tokens.portal, body: { revision: 1 } })
  assert.equal(pub.status, 200, pub.text)
  const s = await call('GET', `/posts/${id}`, { token: S.admin })
  assert.equal(s.json.data.reviews[0].actor_name, 'Esha Editor')
})

t('the sample agent payload published with the docs is accepted as a draft that needs human review', async () => {
  const sample = JSON.parse(readFileSync(join(ROOT, 'public/api/schema/examples/agent-minimal-draft.json'), 'utf8'))
  const r = await call('POST', '/posts', { token: php.tokens.agent, body: sample })
  assert.equal(r.status, 201, r.text)
  assert.equal(r.json.data.post.status, 'draft')
  assert.ok(r.json.data.post.publish_blockers.includes('review_required'), JSON.stringify(r.json.data.post.publish_blockers))
  expectError(await call('POST', `/posts/${encodeURIComponent(sample.external_post_id)}/publish`, { token: php.tokens.agent, body: { revision: 1 } }), 'forbidden', 403)
})

t('restore: an earlier revision is read back and saved on top as a new revision; history keeps everything', async () => {
  const id = encodeURIComponent(PORTAL_POST.external_post_id)
  const before = (await call('GET', `/posts/${id}`, { token: S.editor })).json.data
  const old = await call('GET', `/posts/${id}/revisions/1`, { token: S.editor })
  assert.equal(old.status, 200, old.text)
  assert.equal(old.json.data.content.title, 'Portal sync check')
  assert.equal(old.json.data.content.dek, PORTAL_POST.dek)
  const r = await call('PUT', `/posts/${id}`, { token: S.editor, body: { ...old.json.data.content, base_revision: before.latest_revision } })
  assert.equal(r.status, 200, r.text)
  assert.equal(r.json.data.revision, before.latest_revision + 1)
  const after = (await call('GET', `/posts/${id}`, { token: S.editor })).json.data
  assert.equal(after.revisions.length, before.revisions.length + 1)
  assert.equal(after.revisions.at(-1).actor_name, 'Esha Editor')
  expectError(await call('GET', `/posts/${id}/revisions/999`, { token: S.editor }), 'not_found', 404)
})
