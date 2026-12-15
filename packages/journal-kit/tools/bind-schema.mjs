#!/usr/bin/env node
// Print the site-bound article schema for any stack:  node bind-schema.mjs path/to/site.json > journal-post.schema.json
import { loadSite, bindSchema } from './kit.mjs'
if (!process.argv[2]) {
  console.error('Usage: bind-schema.mjs <site.json>')
  process.exit(2)
}
process.stdout.write(JSON.stringify(bindSchema(loadSite(process.argv[2])), null, 2) + '\n')
