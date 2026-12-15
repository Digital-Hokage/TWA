#!/usr/bin/env node
// Builds the sample site exactly as a second journal-kit integration would be built:
//   1. next build web/            → web/out (static export, its own branding and routes)
//   2. sample images              → web/out/assets/notes/ (generated placeholders, no real photos)
//   3. kit PHP core + contract    → web/out/connector/vendor/journal-kit/  (unchanged kit files)
//   4. this site's integration    → web/out/connector/{index.php,page.php,lib/}
//   5. site-bound schema/OpenAPI  → web/out/connector/schema/
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import sharp from 'sharp'
import { loadSite, checkSite, installPhp, writePublicContract, KIT_VERSION } from 'journal-kit/tools/kit.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const WEB = join(HERE, 'web')
const OUT = join(WEB, 'out')
const require = createRequire(import.meta.url)

const site = checkSite(loadSite(join(HERE, 'site.json')))

if (!process.argv.includes('--skip-next')) {
  const next = require.resolve('next/dist/bin/next')
  const r = spawnSync(process.execPath, [next, 'build', WEB], { stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
if (!existsSync(join(OUT, 'notes', '__shell', 'index.html'))) {
  console.error('sample build: web/out/notes/__shell/index.html is missing')
  process.exit(1)
}

// Placeholder images (flat colours with a soft gradient), so publishing can check that site images exist.
const images = { 'lathe.jpg': ['#7C2D12', '#F59E0B'], 'open-evening-1.jpg': ['#134E4A', '#5EEAD4'], 'open-evening-2.jpg': ['#1E3A8A', '#93C5FD'], 'og.jpg': ['#1C1917', '#9A3412'] }
mkdirSync(join(OUT, 'assets', 'notes'), { recursive: true })
for (const [name, [a, b]] of Object.entries(images)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="1200" height="800" fill="url(#g)"/></svg>`
  await sharp(Buffer.from(svg)).jpeg({ quality: 70 }).toFile(join(OUT, 'assets', 'notes', name))
}

const connector = join(OUT, 'connector')
installPhp(join(connector, 'vendor', 'journal-kit'))
writePublicContract(join(connector, 'schema'), site)
const lib = join(connector, 'lib')
rmSync(lib, { recursive: true, force: true })
mkdirSync(lib, { recursive: true })
for (const f of ['bootstrap.php', 'JsonFileStore.php', 'DirMedia.php', 'FileCredentials.php']) copyFileSync(join(HERE, 'server', f), join(lib, f))
copyFileSync(join(HERE, 'site.json'), join(lib, 'site.json'))
writeFileSync(join(lib, '.htaccess'), 'Require all denied\n')
copyFileSync(join(HERE, 'server', 'connector.php'), join(connector, 'index.php'))
copyFileSync(join(HERE, 'server', 'pages.php'), join(connector, 'page.php'))

console.log(`sample build: ${site.site_id} on journal-kit ${KIT_VERSION} → ${OUT}`)
