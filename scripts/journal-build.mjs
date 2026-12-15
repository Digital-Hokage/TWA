#!/usr/bin/env node
// TWA postbuild (runs after `next build`): installs the journal module into the static export.
//
//   out/api/vendor/journal-kit/   the kit's PHP core + contract (deny-all .htaccess; never edited for TWA)
//   out/api/lib/journal/          TWA's integration: site.json + database, media and credential adapters
//   out/api/schema/               journal-post.schema.json, journal-openapi.json and journal-contract.json,
//                                 generated from the kit contract and TWA's site.json, for agents
//
// Secrets are not involved: tokens and the preview secret stay in twa-private/journal.php on the server.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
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

console.log(`journal-build: journal-kit ${KIT_VERSION} + ${site.site_id} integration installed in out/api`)
