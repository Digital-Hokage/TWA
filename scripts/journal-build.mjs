#!/usr/bin/env node
// TWA postbuild (runs after `next build`): installs the journal module into the static export.
//
//   out/api/vendor/journal-kit/   the kit's PHP core + contract (deny-all .htaccess; never edited for TWA)
//   out/api/lib/journal/          TWA's integration: site.json + database, media and credential adapters
//   out/api/schema/               journal-post.schema.json, journal-openapi.json and journal-contract.json,
//                                 generated from the kit contract and TWA's site.json, for agents
//
//   out/api/lib/first-run/        templates for twa-private/, used once on the live server
//
// Secrets are not involved: tokens and the preview secret stay in twa-private/journal.php on the server.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadSite, checkSite, installPhp, writePublicContract, KIT_VERSION } from 'journal-kit/tools/kit.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'out')
const INTEGRATION = join(ROOT, 'integrations', 'twa-journal')

if (!existsSync(join(OUT, 'blog', '__shell', 'index.html'))) {
  console.error('journal-build: out/blog/__shell/index.html is missing; run `next build` first.')
  process.exit(1)
}

const site = checkSite(loadSite(join(INTEGRATION, 'site.json')))
installPhp(join(OUT, 'api', 'vendor', 'journal-kit'))
writePublicContract(join(OUT, 'api', 'schema'), site)

const lib = join(OUT, 'api', 'lib', 'journal')
rmSync(lib, { recursive: true, force: true })
mkdirSync(lib, { recursive: true })
for (const f of readdirSync(join(INTEGRATION, 'php')).filter((f) => f.endsWith('.php'))) {
  copyFileSync(join(INTEGRATION, 'php', f), join(lib, f))
}
copyFileSync(join(INTEGRATION, 'site.json'), join(lib, 'site.json'))

// Settings templates for first-run setup (public/api/lib/first-run.php); no secrets in them.
const firstRun = join(OUT, 'api', 'lib', 'first-run')
rmSync(firstRun, { recursive: true, force: true })
mkdirSync(firstRun, { recursive: true })
const manifest = {}
for (const f of ['site.php', 'journal.php', 'donations.php', 'claims.json']) {
  copyFileSync(join(ROOT, 'deploy', 'twa-private.example', f), join(firstRun, f))
  manifest[f] = createHash('sha256').update(readFileSync(join(firstRun, f))).digest('hex')
}
writeFileSync(join(firstRun, 'manifest.json'), JSON.stringify(manifest, null, 2))

console.log(`journal-build: journal-kit ${KIT_VERSION} + ${site.site_id} integration installed in out/api`)
