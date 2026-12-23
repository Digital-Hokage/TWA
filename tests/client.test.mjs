// journal-kit's reference PHP client, used the way the BillBase Blog Portal will use it, against
// the real TWA API on a throwaway database: connection status, site scoping, idempotent create,
// stale-edit rejection, preview, publish/unpublish and named revision history.
// This proves the connector against the documented contract; it is not a live BillBase pairing.
//
//   npm run build && PHP_BIN=/path/to/php node --test tests/client.test.mjs
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startPhpServer, phpSkipReason, PHP } from './php-server.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SKIP = phpSkipReason()
let php
let dir

before(async () => {
  if (SKIP) return
  php = await startPhpServer({ port: Number(process.env.TWA_CLIENT_PORT || 8094) })
  dir = mkdtempSync(join(tmpdir(), 'twa-client-'))
})
after(() => {
  php?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

test('reference PHP client: status, scoping, idempotent writes, stale edits, publish cycle', { skip: SKIP }, () => {
  const story = JSON.parse(readFileSync(join(ROOT, 'public/api/schema/examples/demo-story.json'), 'utf8'))
  const article = { ...story, external_post_id: 'billbase:client-0001', slug: 'portal-client-check', title: 'Portal client check' }
  delete article.submitted_by
  const file = join(dir, 'article.json')
  writeFileSync(file, JSON.stringify(article))
  const r = spawnSync(PHP, [join(ROOT, 'tests/fixtures/portal-client.php')], {
    encoding: 'utf8',
    env: { ...process.env, JOURNAL_BASE: `${php.base}/api/v1`, PORTAL_TOKEN: php.tokens.portal, ARTICLE_FILE: file },
    timeout: 60000,
  })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const o = JSON.parse(r.stdout)

  assert.equal(o.status_ok.ok, true)
  assert.equal(o.status_ok.status, 'connected')
  assert.equal(o.status_ok.role, 'publisher')
  assert.deepEqual([o.status_bad_token.ok, o.status_bad_token.status], [false, 'credential_rejected'])
  assert.deepEqual([o.status_unreachable.ok, o.status_unreachable.status], [false, 'unreachable'])
  assert.equal(o.wrong_site.code, 'site_mismatch', 'a credential for one site is refused for another')
  assert.equal(o.caps.site_id, 'twa-chennai')
  assert.ok(o.caps.schema_versions.includes('1.0'))

  assert.deepEqual(o.create, { first_replay: false, retry_replay: true, revision: 1 })
  assert.equal(o.conflicting_create.code, 'post_exists')
  assert.equal(o.conflicting_create.status, 409)
  assert.equal(o.update.revision, 2)
  assert.equal(o.stale.code, 'stale_revision')
  assert.equal(o.stale.details.current_revision, 2)
  assert.equal(o.stale.details.current_revision_by_name, 'BillBase Blog Portal (test)')
  assert.deepEqual(o.preview, { revision: 2, has_token: true })
  assert.deepEqual(o.publish, { status: 'published', repeat_unchanged: true })
  assert.deepEqual(o.listed, ['published'])
  assert.equal(o.unpublish.status, 'unpublished')
  assert.deepEqual(o.history, ['BillBase Blog Portal (test)', 'BillBase Blog Portal (test)'])
})
