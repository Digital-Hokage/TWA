// Starts the real PHP backend for tests: `php -S` on ./out with tests/php-router.php (mirrors
// the .htaccess rules), a throwaway private config + SQLite database in the OS temp dir, and
// freshly generated mock tokens/secrets. No production settings or live credentials are used.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'out')
export const PHP = process.env.PHP_BIN || 'php'
export const VPA = 'PPQR01.REORGO@iob'

/** Why the PHP suites must skip, or false when they can run. */
export function phpSkipReason() {
  const r = spawnSync(PHP, ['-r', 'echo extension_loaded("pdo_sqlite") ? "ok" : "no-sqlite";'], { encoding: 'utf8' })
  if (r.status !== 0) return `PHP not available (${PHP}); set PHP_BIN`
  if (r.stdout.trim() !== 'ok') return 'PHP is missing the pdo_sqlite extension'
  if (!existsSync(join(OUT, 'blog/__shell/index.html'))) return 'run `npm run build` first'
  return false
}

export const tok = (role) => `twa_${role}_${crypto.randomBytes(24).toString('base64url')}`
export const sha = (t) => crypto.createHash('sha256').update(t).digest('hex')

const phpConfig = (obj) => `<?php\nreturn json_decode(<<<'JSON'\n${JSON.stringify(obj, null, 2)}\nJSON, true);\n`

/** Create a staff account with the deployable CLI; returns the one-time password it prints. */
function addStaff(priv, email, name, role) {
  const r = spawnSync(PHP, [join(OUT, 'api/lib/journal/accounts-cli.php'), 'add', email, name, role], { encoding: 'utf8', env: { ...process.env, TWA_PRIVATE_DIR: priv } })
  const m = /One-time password[^\n]*\n\s*(\S+)/.exec(r.stdout)
  if (r.status !== 0 || !m) throw new Error(`accounts-cli add failed: ${r.stdout}${r.stderr}`)
  return m[1]
}

export async function startPhpServer({ port, journal = {} }) {
  const base = `http://127.0.0.1:${port}`
  const tokens = { agent: tok('agent'), agent2: tok('agent'), editor: tok('editor'), publisher: tok('publisher'), portal: tok('publisher'), staff: tok('staff') }
  const bankSecret = crypto.randomBytes(32).toString('hex')
  const priv = mkdtempSync(join(tmpdir(), 'twa-private-'))
  writeFileSync(join(priv, 'site.php'), phpConfig({ site_id: 'twa-chennai', base_url: base, db_path: join(priv, 'twa.sqlite').replace(/\\/g, '/'), require_https: false, environment: 'test' }))
  writeFileSync(join(priv, 'journal.php'), phpConfig({
    tokens: [
      { actor: 'agent:muse', role: 'agent', sha256: sha(tokens.agent) },
      { actor: 'agent:dots', role: 'agent', sha256: sha(tokens.agent2) },
      { actor: 'editor:test-editor', role: 'editor', sha256: sha(tokens.editor) },
      { actor: 'publisher:test', role: 'publisher', sha256: sha(tokens.publisher) },
      // The BillBase Blog Portal as a site-scoped publisher (simulated by the tests).
      { actor: 'portal:billbase-test', role: 'publisher', label: 'BillBase Blog Portal (test)', sha256: sha(tokens.portal), site_id: 'twa-chennai' },
    ],
    preview_secret: crypto.randomBytes(32).toString('hex'),
    preview_ttl_seconds: 600,
    review_policy: 'all_agent',
    media_hosts: ['images.example.org'],
    ...journal, // per-suite additions, e.g. accounts.bootstrap_admins
  }))
  writeFileSync(join(priv, 'donations.php'), phpConfig({
    upi: { vpa: VPA, payee_name: 'THALASSEMIA WELFARE ASSOCIATION', include_reference: true, note_prefix: 'TWA Chennai donation', extra_params: {} },
    campaign_label: 'Lifelong thalassemia care',
    presets: [
      { amount_paise: 250000, label: 'One month of medicines' },
      { amount_paise: 850000, label: 'Full monthly care' },
      { amount_paise: 2550000, label: 'Three patients' },
      { amount_paise: 10200000, label: 'One year of care' },
    ],
    min_paise: 10000,
    max_paise: 10000000,
    qr: { size: 280, margin: 4, ecc: 'M', dark: '#000000', light: '#FFFFFF', frame: 'card', caption: 'Scan with any UPI app', show_vpa: true },
    admin_tokens: [{ actor: 'staff:test-accounts', sha256: sha(tokens.staff) }],
    event_sources: { bank: { secret: bankSecret } },
    receipt_prefix: 'TWA/UPI/',
    intents_per_ip_15min: 500,
  }))
  const server = spawn(PHP, ['-S', `127.0.0.1:${port}`, '-t', OUT, join(ROOT, 'tests/php-router.php')], {
    env: { ...process.env, TWA_PRIVATE_DIR: priv },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  // Drain the request log so the pipe never fills; show it when TWA_TEST_DEBUG is set.
  server.stderr.on('data', (d) => { if (process.env.TWA_TEST_DEBUG) process.stderr.write(d) })
  const close = () => {
    server.kill()
    rmSync(priv, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/api/v1`)).ok) return { base, tokens, bankSecret, close, addStaff: (email, name, role = 'editor') => addStaff(priv, email, name, role) } } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100))
  }
  close()
  throw new Error('PHP server did not start')
}
