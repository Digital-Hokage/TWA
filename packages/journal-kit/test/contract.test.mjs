// journal-kit's own consistency checks: every part of the core (contract.json, the article and
// site JSON Schemas, the OpenAPI contract, the PHP core, the TypeScript types, the React blocks
// and the stylesheet) must describe the same version, blocks, layouts, routes and error codes.
//
//   node --test packages/journal-kit/test/contract.test.mjs      (PHP checks run when PHP_BIN or php is available)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { KIT_ROOT, contract, articleSchema, siteSchema, openapi, satisfies, bindSchema, bindOpenApi, checkSite } from '../tools/kit.mjs'

const read = (p) => readFileSync(join(KIT_ROOT, p), 'utf8').replace(/\r\n/g, '\n') // checkouts may use CRLF
const json = (p) => JSON.parse(read(p))
const pkg = json('package.json')
const keys = (o) => Object.keys(o).sort()
const PHP = process.env.PHP_BIN || 'php'
const NO_PHP = spawnSync(PHP, ['-v']).status !== 0 && 'PHP not available; set PHP_BIN'

function walk(dir, ext, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, ext, out)
    else if (p.endsWith(ext)) out.push(p)
  }
  return out
}

/* ── Versions ── */

test('one version everywhere: contract, package, PHP Kit::VERSION and the changelog', () => {
  assert.match(contract.kit_version, /^\d+\.\d+\.\d+$/)
  assert.equal(pkg.version, contract.kit_version)
  assert.deepEqual(pkg.journalKit, { kit_version: contract.kit_version, api_version: contract.api_version, schema_versions: contract.schema_versions })
  assert.equal(/const VERSION = '([^']+)'/.exec(read('php/src/Kit.php'))[1], contract.kit_version)
  assert.match(read('CHANGELOG.md'), new RegExp(`^## ${contract.kit_version.replace(/\./g, '\\.')}\\b`, 'm'))
  assert.equal(openapi.info.version, contract.kit_version)
  assert.ok(articleSchema.properties.schema_version.const === contract.schema_versions.at(-1) || articleSchema.properties.schema_version.enum?.join() === contract.schema_versions.join())
})

test('site compatibility uses caret ranges on the kit version', () => {
  const [major, minor] = contract.kit_version.split('.').map(Number)
  assert.ok(satisfies(`^${contract.kit_version}`))
  assert.ok(satisfies(`^${major}.0.0`))
  assert.ok(!satisfies(`^${major + 1}.0.0`))
  assert.ok(!satisfies(`^${major}.${minor + 1}.0`))
  assert.ok(!satisfies('>=1.0.0'), 'only caret ranges')
  const php = read('php/src/Site.php')
  assert.match(php, /public static function satisfies/)
})

/* ── Article schema ↔ contract ── */

test('the article schema lists exactly the contract\'s blocks, layouts, palettes, hero styles and limits', () => {
  const p = articleSchema.properties
  const blockTypes = articleSchema.$defs.block.oneOf.map((b) => b.properties.type.const)
  assert.deepEqual(blockTypes.sort(), keys(contract.blocks))
  assert.deepEqual([...p.layout.enum].sort(), keys(contract.layouts))
  assert.deepEqual([...p.palette.enum].sort(), keys(contract.palettes))
  assert.deepEqual([...p.hero.properties.style.enum].sort(), keys(contract.hero_styles))
  assert.equal(p.blocks.maxItems, contract.limits.max_blocks)
  assert.equal(p.topics.maxItems, contract.limits.max_topics)
  assert.equal(p.slug.pattern, contract.identifiers.slug)
  assert.equal(p.slug.maxLength, contract.identifiers.slug_max_length)
  assert.deepEqual(p.slug.not.enum, contract.reserved_slugs)
  assert.equal(p.external_post_id.pattern, contract.identifiers.external_post_id)
  assert.equal(p.site_id.pattern, contract.identifiers.site_id)
  assert.equal(p.language.pattern, contract.identifiers.language)
  for (const [id, l] of Object.entries(contract.layouts)) {
    assert.match(p.palette.description, new RegExp(`${id}=${l.palette}`), `palette default for ${id}`)
    assert.match(p.hero.properties.style.description, new RegExp(`${id}=${l.hero_with_image}`), `hero default for ${id}`)
  }
})

test('the kit\'s example drafts are valid; unsafe content is not', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false })
  addFormats(ajv)
  const v = ajv.compile(articleSchema)
  const ex = Object.fromEntries(['story', 'guide', 'event'].map((n) => [n, json(`contract/examples/${n}.json`)]))
  for (const [n, d] of Object.entries(ex)) assert.ok(v(d), `${n}: ${JSON.stringify(v.errors)}`)
  const bad = {
    html: { blocks: [{ type: 'paragraph', text: '<script>alert(1)</script>' }] },
    jslink: { blocks: [{ type: 'paragraph', text: '[x](javascript:alert(1))' }] },
    css: { style: 'body{display:none}' },
    unknownBlock: { blocks: [{ type: 'embed', html: '<iframe>' }] },
    svg: { hero: { image: { src: '/images/a.svg', alt: 'a' } } },
    traversal: { hero: { image: { src: '/images/../secret.jpg', alt: 'a' } } },
    httpImage: { hero: { image: { src: 'http://example.org/a.jpg', alt: 'a' } } },
    reservedSlug: { slug: contract.reserved_slugs[0] },
  }
  for (const [k, patch] of Object.entries(bad)) assert.equal(v({ ...ex.story, ...patch }), false, k)
})

/* ── Site schema and binding ── */

test('site.schema.json accepts a minimal site and binding fixes the site\'s values', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false })
  addFormats(ajv)
  const v = ajv.compile(siteSchema)
  const site = {
    kit: `^${contract.kit_version}`, site_id: 'example-site', name: 'Example', journal_name: 'Example Journal',
    origin: 'https://example.org', paths: { journal: '/journal', api: '/api/v1' }, locale: 'en-US', time_zone: 'UTC',
    languages: [{ code: 'en', label: 'English' }], topics: [{ id: 'news', label: 'News' }, { id: 'health', label: 'Health', sensitive: true }],
    media: { site_paths: ['/images/'] }, seo: { title_suffix: ' | Example' },
  }
  assert.ok(v(site), JSON.stringify(v.errors))
  assert.equal(v({ ...site, site_id: 'Not Valid' }), false)
  assert.equal(v({ ...site, origin: 'http://example.org' }), false, 'https origins only')
  assert.equal(v({ ...site, extra: true }), false, 'unknown keys are rejected')
  checkSite(site)
  assert.throws(() => checkSite({ ...site, kit: '^99.0.0' }), /needs journal-kit/)
  const bound = bindSchema(site)
  assert.equal(bound.properties.site_id.const, 'example-site')
  assert.deepEqual(bound.properties.topics.items.enum, ['news', 'health'])
  assert.deepEqual(bound.properties.language.enum, ['en'])
  assert.match(bound.properties.health_content.description, /health/)
  const b = new Ajv2020({ strict: false }).compile(bound.$defs.mediaSrc)
  assert.ok(b('/images/a/b.jpg') && b('https://cdn.example.net/a.webp'))
  assert.ok(!b('/uploads/a.jpg') && !b('/images/../a.jpg') && !b('/images/a.svg'))
  const oa = bindOpenApi(site)
  assert.equal(oa.servers[0].url, 'https://example.org/api/v1')
  assert.equal(oa.components.schemas.Article.$ref, 'journal-post.schema.json')
})

/* ── Connector contract ↔ PHP router ── */

test('OpenAPI paths and methods are exactly the PHP router\'s routes', () => {
  const fromOpenApi = []
  for (const [path, ops] of Object.entries(openapi.paths)) {
    for (const m of Object.keys(ops)) if (['get', 'post', 'put', 'delete', 'patch'].includes(m)) fromOpenApi.push(`${m.toUpperCase()} ${path}`)
  }
  const php = read('php/src/Router.php')
  const body = /public function routes\(\): array\s*\{([\s\S]*?)\n    \}/.exec(php)[1]
  const fromPhp = [...body.matchAll(/"([A-Z]+) \$a([^"?]*)(?:\?[^"]*)?"/g)].map((m) => `${m[1]} ${m[2]}`)
  assert.deepEqual(fromPhp.sort(), fromOpenApi.sort())
})

test('permissions in OpenAPI, the router and the roles agree', () => {
  const all = new Set(Object.values(contract.roles).flat())
  const used = new Set()
  for (const ops of Object.values(openapi.paths)) {
    for (const op of Object.values(ops)) {
      if (!op || typeof op !== 'object' || !('responses' in op)) continue
      if (op['x-permission']) { assert.ok(all.has(op['x-permission']), op['x-permission']); used.add(op['x-permission']) }
      else assert.deepEqual(op.security, [], `${op.operationId} is public`)
    }
  }
  const php = read('php/src/Router.php')
  for (const p of [...php.matchAll(/'((?:posts\.[a-z]+)|capabilities)'/g)].map((m) => m[1])) assert.ok(used.has(p), `router permission ${p} is documented`)
  for (const p of all) if (p !== 'posts.feature') assert.ok(used.has(p), `${p} guards an endpoint`)
  assert.match(read('php/src/Validation/ArticleValidator.php') + read('php/src/Workflow.php'), /posts\.feature/, 'posts.feature gates the featured flag')
  assert.deepEqual(contract.roles.agent.filter((p) => /^posts\.(publish|unpublish|review)$/.test(p)), [], 'agents are draft-only')
})

test('every error the PHP core raises is in the contract with the same status', () => {
  const raised = new Map()
  for (const f of walk(join(KIT_ROOT, 'php/src'), '.php')) {
    for (const m of readFileSync(f, 'utf8').matchAll(/new ApiError\(\s*(\d{3}),\s*'([a-z_]+)'/g)) raised.set(m[2], Number(m[1]))
  }
  assert.ok(raised.size >= 10)
  for (const [code, status] of raised) assert.equal(contract.errors[code], status, `${code} → ${status}`)
  const documented = JSON.stringify(openapi)
  for (const code of Object.keys(contract.errors)) assert.ok(documented.includes(code), `${code} appears in openapi.json`)
})

/* ── Blocks, types and styles ↔ contract ── */

test('every contract block is typed, validated by PHP and rendered by React', () => {
  const types = read('src/types.ts')
  const tsUnion = /export type BlockType =([\s\S]*?)\n\n/.exec(read('src/contract.ts'))[1]
  const validator = read('php/src/Validation/ArticleValidator.php')
  const blocks = read('src/Blocks.tsx')
  for (const b of Object.keys(contract.blocks)) {
    assert.match(types, new RegExp(`type: '${b}'`), `types.ts: ${b}`)
    assert.match(tsUnion, new RegExp(`'${b}'`), `contract.ts BlockType: ${b}`)
    assert.match(validator, new RegExp(`case '${b}':`), `ArticleValidator: ${b}`)
    assert.match(blocks, new RegExp(`case '${b}':`), `Blocks.tsx: ${b}`)
  }
  const interactive = Object.entries(contract.blocks).filter(([, d]) => d.interactive).map(([k]) => k)
  assert.deepEqual(interactive.sort(), ['checklist', 'faq', 'gallery', 'quiz'])
  for (const b of interactive) assert.ok(contract.blocks[b].keyboard, `${b} documents its keyboard behaviour`)
})

test('TypeScript unions match the contract', () => {
  const ts = read('src/contract.ts')
  const union = (name) => [...new RegExp(`export type ${name} = ([^\\n]+)`).exec(ts)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort()
  assert.deepEqual(union('Layout'), keys(contract.layouts))
  assert.deepEqual(union('Palette'), keys(contract.palettes))
  assert.deepEqual(union('HeroStyle'), keys(contract.hero_styles))
})

test('the stylesheet\'s palettes use the contract\'s colours', () => {
  const css = read('src/styles.css')
  for (const [name, c] of Object.entries(contract.palettes)) {
    const rule = new RegExp(`\\[data-palette="${name}"\\]\\s*\\{([^}]*)\\}`).exec(css)
    assert.ok(rule, `palette ${name} is styled`)
    for (const [k, v] of Object.entries(c)) {
      const prop = `--jr-${k.replace('_', '-')}`
      assert.match(rule[1], new RegExp(`${prop}:\\s*${v}`, 'i'), `${name} ${prop}`)
    }
  }
  for (const layout of Object.keys(contract.layouts)) assert.match(css, new RegExp(`\\.jr-layout-${layout}\\b`))
})

test('package exports point at files that exist', () => {
  for (const [k, v] of Object.entries(pkg.exports)) {
    if (v.includes('*')) continue
    assert.ok(statSync(join(KIT_ROOT, v)).isFile(), `${k} → ${v}`)
  }
  for (const [k, v] of Object.entries(pkg.bin)) assert.ok(statSync(join(KIT_ROOT, v)).isFile(), `${k} → ${v}`)
})

/* ── PHP reads the same contract ── */

test('the PHP core loads the contract and agrees with it', { skip: NO_PHP }, () => {
  const script = `require ${JSON.stringify(join(KIT_ROOT, 'php/autoload.php').replace(/\\/g, '/'))};
    $c = JournalKit\\Contract::load();
    echo json_encode(['version' => JournalKit\\Kit::VERSION, 'contract' => $c->version(), 'blocks' => $c->blockTypes(), 'layouts' => $c->layouts(), 'interactive' => $c->interactiveBlocks(), 'roles' => $c->roles(), 'api' => $c->apiVersion()]);`
  const r = spawnSync(PHP, ['-r', script], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.version, contract.kit_version)
  assert.equal(out.contract, contract.kit_version)
  assert.equal(out.api, contract.api_version)
  assert.deepEqual(out.blocks, Object.keys(contract.blocks))
  assert.deepEqual(out.layouts, Object.keys(contract.layouts))
  assert.deepEqual(out.interactive.sort(), Object.entries(contract.blocks).filter(([, d]) => d.interactive).map(([k]) => k).sort())
  assert.deepEqual(out.roles, contract.roles)
})

test('every PHP file in the core parses', { skip: NO_PHP }, () => {
  for (const f of walk(join(KIT_ROOT, 'php'), '.php')) {
    const r = spawnSync(PHP, ['-l', f], { encoding: 'utf8' })
    assert.equal(r.status, 0, `${f}: ${r.stdout}${r.stderr}`)
  }
})
