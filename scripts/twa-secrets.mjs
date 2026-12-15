#!/usr/bin/env node
// Generate credentials for the private TWA config (twa-private/*.php).
//
//   node scripts/twa-secrets.mjs token <role> <name>   → a bearer token + its SHA-256 digest
//   node scripts/twa-secrets.mjs secret                → 64 hex chars (preview_secret, event secrets)
//   node scripts/twa-secrets.mjs digest <token>        → SHA-256 digest of an existing token
//
// Store ONLY the digest in the config file. Hand the token to its holder once, over a
// private channel. Nothing is written to disk or sent anywhere.
import { createHash, randomBytes } from 'node:crypto'

const [cmd, a, b] = process.argv.slice(2)
const digest = (t) => createHash('sha256').update(t).digest('hex')

if (cmd === 'token') {
  const role = (a ?? 'agent').replace(/[^a-z]/g, '')
  const name = (b ?? 'unnamed').replace(/[^a-z0-9-]/gi, '').toLowerCase()
  const token = `twa_${role}_${randomBytes(24).toString('base64url')}`
  console.log(`actor:  ${role}:${name}`)
  console.log(`token:  ${token}`)
  console.log(`sha256: ${digest(token)}`)
} else if (cmd === 'secret') {
  console.log(randomBytes(32).toString('hex'))
} else if (cmd === 'digest' && a) {
  console.log(digest(a))
} else {
  console.log('Usage: node scripts/twa-secrets.mjs token <agent|editor|publisher|staff> <name> | secret | digest <token>')
  process.exit(1)
}
