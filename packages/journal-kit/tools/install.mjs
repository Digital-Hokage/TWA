#!/usr/bin/env node
// Install journal-kit into a static export for PHP hosting.
//
//   node packages/journal-kit/tools/install.mjs --site site.json --out out \
//        [--vendor api/vendor/journal-kit] [--public api/schema]
//
// Copies the PHP core + contract to <out>/<vendor> (deny-all .htaccess) and writes the site-bound
// journal-post.schema.json, journal-openapi.json and journal-contract.json to <out>/<public>.
import { join } from 'node:path'
import { loadSite, installPhp, writePublicContract, KIT_VERSION } from './kit.mjs'

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []))
if (!args.site || !args.out) {
  console.error('Usage: install.mjs --site <site.json> --out <export dir> [--vendor api/vendor/journal-kit] [--public api/schema]')
  process.exit(2)
}
const site = loadSite(args.site)
installPhp(join(args.out, args.vendor ?? 'api/vendor/journal-kit'))
writePublicContract(join(args.out, args.public ?? 'api/schema'), site)
console.log(`journal-kit ${KIT_VERSION} installed for ${site.site_id} in ${args.out}`)
