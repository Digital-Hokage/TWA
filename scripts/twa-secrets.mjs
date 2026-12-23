#!/usr/bin/env node
// Generate credentials for the private TWA config (twa-private/*.php).
//
//   node scripts/twa-secrets.mjs token <role> <name>   → a bearer token + its SHA-256 digest
//   node scripts/twa-secrets.mjs secret                → 64 hex chars (preview_secret, event secrets)
//   node scripts/twa-secrets.mjs digest <token>        → SHA-256 digest of an existing token
//   node scripts/twa-secrets.mjs admin <email> "<Name>" → first Blog Admin account: a one-time
//        password + its bcrypt hash for journal.php → accounts.bootstrap_admins (no SSH needed)
//   node scripts/twa-secrets.mjs claim <email>          → the same first account for first-run setup: a
//        one-time password + the digest for deploy/twa-private.example/claims.json (safe to commit)
//
// Store ONLY the digest in the config file. Hand the token to its holder once, over a
// private channel. Nothing is written to disk or sent anywhere.
import { createHash, randomBytes, randomInt } from 'node:crypto'

const [cmd, a, b] = process.argv.slice(2)
const digest = (t) => createHash('sha256').update(t).digest('hex')
/** Same alphabet and shape as journal-kit's one-time passwords (no 0/O/1/l/I). */
const oneTimePassword = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  return Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('')).join('-')
}

if (cmd === 'token') {
  const role = (a ?? 'agent').replace(/[^a-z]/g, '')
  const name = (b ?? 'unnamed').replace(/[^a-z0-9-]/gi, '').toLowerCase()
  const token = `twa_${role}_${randomBytes(24).toString('base64url')}`
  console.log(`actor:  ${role}:${name}`)
  console.log(`token:  ${token}`)
  console.log(`sha256: ${digest(token)}`)
} else if (cmd === 'secret') {
  console.log(randomBytes(32).toString('hex'))
} else if (cmd === 'claim' && a) {
  const otp = oneTimePassword()
  const expires = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
  console.log(`one-time password: ${otp}`)
  console.log(`claim_sha256: ${digest(`${a.trim().toLowerCase()}\n${otp}`)}`)
  console.log(`expires: ${expires}`)
} else if (cmd === 'admin' && a && b) {
  const otp = oneTimePassword()
  const { default: bcrypt } = await import('bcryptjs')
  const hash = bcrypt.hashSync(otp, 10).replace(/^\$2b\$/, '$2y$') // PHP's own prefix; same algorithm
  console.log('Add to twa-private/journal.php under accounts → bootstrap_admins:')
  console.log(`  ['email' => '${a.trim().toLowerCase()}', 'name' => '${b.replace(/'/g, '')}', 'password_hash' => '${hash}'],`)
  console.log('')
  console.log(`One-time password (give it to ${a} privately; it must be changed at first sign-in):`)
  console.log(`  ${otp}`)
  console.log('After their first sign-in creates the account, remove the entry from journal.php.')
} else if (cmd === 'digest' && a) {
  console.log(digest(a))
} else {
  console.log('Usage: node scripts/twa-secrets.mjs token <agent|editor|publisher|staff> <name> | secret | digest <token> | admin <email> "<Name>" | claim <email>')
  process.exit(1)
}
