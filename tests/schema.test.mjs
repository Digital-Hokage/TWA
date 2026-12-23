// TWA's draft schema: journal-kit's article schema bound to integrations/twa-journal/site.json
// (site_id, categories, languages and media folders fixed). Validated with Ajv (draft 2020-12)
// against the TWA demo drafts, plus the unsafe or off-site payloads it must reject.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { bindSchema, loadSite } from 'journal-kit/tools/kit.mjs'

const ROOT = new URL('../', import.meta.url)
const site = loadSite(new URL('integrations/twa-journal/site.json', ROOT))
const schema = bindSchema(site)
const load = (n) => JSON.parse(readFileSync(new URL(`public/api/schema/examples/${n}.json`, ROOT), 'utf8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const validate = ajv.compile(schema)

test('the published schema is the one generated from the kit and TWA\'s site.json', { skip: !existsSync(new URL('out/api/schema/journal-post.schema.json', ROOT)) && 'run `npm run build` first' }, () => {
  const published = JSON.parse(readFileSync(new URL('out/api/schema/journal-post.schema.json', ROOT), 'utf8'))
  assert.deepEqual(published, schema)
  assert.equal(schema.$id, 'https://twachennai.org/api/schema/journal-post.schema.json')
  assert.equal(schema.properties.site_id.const, 'twa-chennai')
  assert.deepEqual(schema.properties.language.enum, ['en', 'ta'])
})

for (const name of ['demo-story', 'demo-guide', 'demo-event', 'agent-minimal-draft']) {
  test(`${name} is a valid schema 1.0 draft`, () => {
    const ok = validate(load(name))
    assert.ok(ok, JSON.stringify(validate.errors, null, 2))
  })
}

test('schema rejects raw HTML, javascript: links, unknown blocks, other sites and unknown categories', () => {
  const base = load('demo-story')
  const cases = {
    html: { ...base, blocks: [{ type: 'paragraph', text: 'Hello <script>alert(1)</script>' }] },
    jslink: { ...base, blocks: [{ type: 'paragraph', text: 'Click [here](javascript:alert(1))' }] },
    unknownBlock: { ...base, blocks: [{ type: 'html', html: '<b>x</b>' }] },
    css: { ...base, style: 'body{display:none}' },
    otherSite: { ...base, site_id: 'another-site' },
    svg: { ...base, hero: { image: { src: '/images/x.svg', alt: 'x' } } },
    noAlt: { ...base, blocks: [{ type: 'image', image: { src: '/images/story/vhs-blood-bank.jpg' } }] },
    unknownTopic: { ...base, topics: ['woodwork'] },
    outsideMedia: { ...base, hero: { image: { src: '/assets/notes/x.jpg', alt: 'x' } } },
    unknownLanguage: { ...base, language: 'cy' },
  }
  for (const [k, payload] of Object.entries(cases)) {
    assert.equal(validate(payload), false, `${k} should be rejected`)
  }
})
