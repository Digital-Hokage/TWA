'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { contract, HERO_STYLES, PALETTES } from '../contract'
import { DeskError, describe, type FieldIssue } from './api'
import { BlockList } from './Blocks'
import { MediaField } from './Media'
import type { Article, PostStatus } from './types'
import { Alert, Check, IssueContext, Section, Select, TextArea, TextInput, clean, useDesk, type Notice } from './ui'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '')
}

/** A fresh draft for the chosen layout, using the layout's own starting structure. */
export function newArticle(siteId: string, layout: Article['layout'], author: string): Article {
  const id = `desk:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const starter: Record<string, Article['blocks']> = {
    story: [{ type: 'paragraph', text: '', lead: true }, { type: 'paragraph', text: '' }],
    guide: [{ type: 'paragraph', text: '', lead: true }, { type: 'heading', text: '', level: 2 }, { type: 'paragraph', text: '' }, { type: 'heading', text: '', level: 2 }, { type: 'paragraph', text: '' }],
    event: [{ type: 'paragraph', text: '', lead: true }, { type: 'gallery', title: '', images: [] }],
  }
  return {
    schema_version: contract.schema_versions[0],
    site_id: siteId,
    external_post_id: id,
    slug: '',
    title: '',
    summary: '',
    layout,
    topics: [],
    byline: { authors: [{ name: author }] },
    sources: [],
    blocks: starter[layout],
    ...(layout === 'event' ? { event: { start_date: '' } } : {}),
  }
}

/** The request body for POST/PUT: the editable content without server-only or empty fields. */
function toBody(a: Article, base: number | null, canFeature: boolean): Record<string, unknown> {
  const { featured, ...rest } = a
  const body = clean({ ...rest, schema_version: a.schema_version ?? contract.schema_versions[0] }) as Record<string, unknown>
  delete body.submitted_by // provenance belongs to the revision that came from an agent, not to staff edits
  body.topics = a.topics
  body.blocks = clean(a.blocks)
  if (a.layout !== 'event') delete body.event
  if (base !== null) body.base_revision = base
  if (canFeature) body.featured = !!featured
  return body
}

type SaveResult = { status: PostStatus; revision: number; unchanged: boolean; warnings: FieldIssue[] }

export function ArticleEditor({ initial, status, onSaved, onCancel }: {
  initial: Article
  status: PostStatus | null // null for a new article
  onSaved: (r: SaveResult) => void
  onCancel?: () => void
}) {
  const { api, caps, can, site } = useDesk()
  const [a, setA] = useState<Article>(initial)
  const [dirty, setDirty] = useState(false)
  const [slugTouched, setSlugTouched] = useState(!!status)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const [issues, setIssues] = useState<{ errors: FieldIssue[]; warnings: FieldIssue[] }>({ errors: [], warnings: [] })
  const [stale, setStale] = useState<{ latest: number; by?: string; at?: string } | null>(null)
  const [base, setBase] = useState<number | null>(status ? status.latest_revision : null)
  const created = useRef(!!status)
  const top = useRef<HTMLDivElement>(null)

  useEffect(() => { setA(initial); setDirty(false); setBase(status ? status.latest_revision : null); created.current = !!status }, [initial, status])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const set = <K extends keyof Article>(k: K, v: Article[K]) => { setA((x) => ({ ...x, [k]: v })); setDirty(true) }
  const topics = caps.topic_details
  const sensitive = useMemo(() => a.health_content || a.topics.some((t) => caps.health_topics.includes(t)), [a.health_content, a.topics, caps.health_topics])
  const layoutPreset = contract.layouts[a.layout]
  const authors = a.byline?.authors ?? []

  async function save(overwrite = false) {
    if (busy) return
    setBusy(true)
    setNotice(null)
    setStale(null)
    try {
      let r: { post: PostStatus; revision?: number; unchanged?: boolean; idempotent_replay?: boolean; __warnings?: FieldIssue[] }
      const useBase = overwrite && stale ? stale.latest : base
      if (!created.current) {
        r = await api('/posts', { method: 'POST', json: toBody(a, null, can('posts.feature')) })
        created.current = true
      } else {
        r = await api(`/posts/${encodeURIComponent(a.external_post_id)}`, { method: 'PUT', json: toBody(a, useBase, can('posts.feature')) })
      }
      const warnings = r.__warnings ?? []
      setIssues({ errors: [], warnings })
      setDirty(false)
      setBase(r.post.latest_revision)
      const revision = r.revision ?? r.post.latest_revision
      setNotice({ kind: warnings.length ? 'warn' : 'ok', text: r.unchanged ? 'No changes to save.' : `Saved as revision ${revision}${r.post.status === 'published' ? ` · readers still see revision ${r.post.published_revision} until you publish` : ''}.${warnings.length ? ` ${warnings.length} suggestion${warnings.length === 1 ? '' : 's'} below.` : ''}` })
      onSaved({ status: r.post, revision, unchanged: !!r.unchanged, warnings })
    } catch (e) {
      if (e instanceof DeskError && e.code === 'post_exists') {
        // A retry after a lost response: the first save went through. Switch to updating it.
        created.current = true
        setBase((e.details.current_revision as number) ?? base)
        setNotice({ kind: 'warn', text: 'This article was already saved (your earlier attempt reached the server). Review it and save again to add your latest changes as a new revision.' })
      } else if (e instanceof DeskError && e.code === 'stale_revision') {
        setStale({ latest: Number(e.details.current_revision), by: (e.details.current_revision_by_name ?? e.details.current_revision_by) as string | undefined, at: e.details.current_revision_at as string | undefined })
      } else if (e instanceof DeskError && e.code === 'validation_failed') {
        setIssues({ errors: e.fields, warnings: e.warnings })
        setNotice({ kind: 'error', text: `Not saved: ${e.fields.length} field${e.fields.length === 1 ? '' : 's'} to fix (marked below).` })
      } else {
        setNotice({ kind: 'error', text: `Not saved. ${describe(e)}` })
      }
      top.current?.scrollIntoView({ block: 'start' })
    } finally {
      setBusy(false)
    }
  }

  const summaryShort = a.summary.trim().length < 20

  return (
    <IssueContext.Provider value={issues}>
      <form className="jr-editor" onSubmit={(e) => { e.preventDefault(); save() }} noValidate>
        <div ref={top} className="jr-editor-top">
          {status?.status === 'published' && (
            <p className="jr-desk-box jr-desk-box--info">Readers see revision {status.published_revision} at {site.articlePath(status.slug)}. Saving creates a new draft revision; the live article does not change until a publisher publishes it.</p>
          )}
          <Alert notice={notice} onClose={() => setNotice(null)} />
          {stale && (
            <div className="jr-alert jr-alert--error" role="alert">
              <p><strong>Someone saved a newer version first.</strong> Revision {stale.latest}{stale.by ? ` by ${stale.by}` : ''}{stale.at ? ` (${site.formatDateTime(stale.at)})` : ''} replaced the one you opened ({base}). Your edits are still here and were not saved.</p>
              <div className="jr-row">
                <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={() => onCancel?.()}>Discard mine and load the latest</button>
                <button type="button" className="jr-btn jr-btn--primary jr-btn--sm" onClick={() => { if (window.confirm(`Save your version on top of revision ${stale.latest}? Their changes stay in the history, but the new revision will be yours.`)) save(true) }}>Save my version as the newest</button>
              </div>
            </div>
          )}
        </div>

        <Section title="Basics" id="ed-basics">
          <div className="jr-desk-grid2">
            <Select label="Layout" value={a.layout} path="$.layout" onChange={(v) => set('layout', v as Article['layout'])} required
              options={caps.layouts.map((l) => ({ value: l.id, label: l.label }))} hint={layoutPreset ? `Default palette ${layoutPreset.palette}.` : undefined} />
            <Select label="Language" value={a.language ?? caps.languages[0]} path="$.language" onChange={(v) => set('language', v)}
              options={caps.languages.map((l) => ({ value: l, label: site.config.languages.find((x) => x.code === l)?.label ?? l }))} />
            <TextInput label="Title" value={a.title} path="$.title" max={140} required className="jr-span-all"
              onChange={(v) => { setA((x) => ({ ...x, title: v, ...(slugTouched ? {} : { slug: slugify(v) }) })); setDirty(true) }} />
            <TextInput label="Standfirst (optional)" value={a.dek} path="$.dek" max={280} className="jr-span-all" hint="One or two sentences under the title." onChange={(v) => set('dek', v)} />
            <TextArea label="Summary" value={a.summary} path="$.summary" max={300} required rows={2} className="jr-span-all"
              hint={summaryShort ? 'At least 20 characters. Shown on Journal cards and in search results.' : 'Shown on Journal cards and in search results.'} onChange={(v) => set('summary', v)} />
            <TextInput label="Web address (slug)" value={a.slug} path="$.slug" max={80} required
              hint={<>Article URL: {site.articlePath(a.slug || 'your-slug')}{status?.status === 'published' ? ' — changing it keeps a redirect from the old address.' : ''}</>}
              onChange={(v) => { setSlugTouched(true); set('slug', slugify(v) === v ? v : v.toLowerCase().replace(/[^a-z0-9-]/g, '-')) }} />
            {can('posts.feature') && <Check label={`Featured story on ${site.journalPath}/`} checked={!!a.featured} onChange={(v) => set('featured', v)} />}
          </div>
          <fieldset className="jr-topics">
            <legend>Topics <span className="jr-hint">(up to {caps.limits.max_topics}; health topics need sources and a reviewer)</span></legend>
            <div className="jr-topic-grid">
              {topics.map((t) => {
                const on = a.topics.includes(t.id)
                return (
                  <label key={t.id} className="jr-check">
                    <input type="checkbox" checked={on} disabled={!on && a.topics.length >= caps.limits.max_topics}
                      onChange={(e) => set('topics', e.target.checked ? [...a.topics, t.id] : a.topics.filter((x) => x !== t.id))} />
                    <span>{t.label}{t.sensitive ? ' · health' : ''}</span>
                  </label>
                )
              })}
            </div>
          </fieldset>
          <Check label="This article gives health or medical information" checked={!!a.health_content} onChange={(v) => set('health_content', v)}
            hint={sensitive ? 'Health content needs cited sources and an approval from a named reviewer before it can be published.' : undefined} />
        </Section>

        {a.layout === 'event' && (
          <Section title="Event details" id="ed-event">
            <div className="jr-desk-grid2">
              <TextInput label="Start date" type="date" value={a.event?.start_date} path="$.event.start_date" required onChange={(v) => set('event', { ...(a.event ?? { start_date: '' }), start_date: v })} />
              <TextInput label="End date (optional)" type="date" value={a.event?.end_date} path="$.event.end_date" onChange={(v) => set('event', { ...(a.event ?? { start_date: '' }), end_date: v })} />
              <TextInput label="Location" value={a.event?.location} path="$.event.location" max={120} className="jr-span-all" onChange={(v) => set('event', { ...(a.event ?? { start_date: '' }), location: v })} />
            </div>
          </Section>
        )}

        <Section title="Presentation" id="ed-look">
          <div className="jr-desk-grid2">
            <Select label="Palette" value={a.palette ?? ''} path="$.palette" onChange={(v) => set('palette', (v || null) as Article['palette'])}
              options={[{ value: '', label: `Layout default (${layoutPreset?.palette ?? '—'})` }, ...PALETTES.map((p) => ({ value: p, label: cap(p) }))]} />
            <Select label="Hero" value={a.hero?.style ?? ''} path="$.hero.style" onChange={(v) => set('hero', { ...(a.hero ?? {}), style: (v || null) as never })}
              options={[{ value: '', label: 'Layout default' }, ...HERO_STYLES.map((h) => ({ value: h, label: contract.hero_styles[h].label }))]}
              hint="Immersive, split and banner heroes need a hero image." />
            <TextInput label="Kicker above the title (optional)" value={a.hero?.kicker} path="$.hero.kicker" max={40} onChange={(v) => set('hero', { ...(a.hero ?? {}), kicker: v })} />
          </div>
          <MediaField label="Hero image" value={a.hero?.image} path="$.hero.image" caption={false} onChange={(m) => set('hero', { ...(a.hero ?? {}), image: m })} />
        </Section>

        <Section title="Content" id="ed-content" aside={<span className="jr-hint">Galleries, FAQs, checklists and quizzes work with a keyboard and on phones.</span>}>
          <BlockList blocks={a.blocks} max={caps.limits.max_blocks} onChange={(b) => set('blocks', b)} />
        </Section>

        <Section title="Byline and sources" id="ed-credit">
          <fieldset className="jr-repeat">
            <legend>Authors (1–5)</legend>
            {authors.map((au, i) => (
              <div key={i} className="jr-repeat-item jr-desk-grid2">
                <TextInput label={`Author ${i + 1} name`} value={au.name} path={`$.byline.authors[${i}].name`} max={80} required
                  onChange={(v) => set('byline', { authors: authors.map((x, j) => (j === i ? { ...x, name: v } : x)) })} />
                <TextInput label="Role (optional)" value={au.role} path={`$.byline.authors[${i}].role`} max={80} placeholder="e.g. Parent, volunteer, staff member"
                  onChange={(v) => set('byline', { authors: authors.map((x, j) => (j === i ? { ...x, role: v } : x)) })} />
                {authors.length > 1 && <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={() => set('byline', { authors: authors.filter((_, j) => j !== i) })}>Remove author</button>}
              </div>
            ))}
            <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={authors.length >= 5} onClick={() => set('byline', { authors: [...authors, { name: '' }] })}>Add author</button>
          </fieldset>
          <fieldset className="jr-repeat">
            <legend>Sources {sensitive && <span className="jr-desk-chip jr-desk-chip--warn">needed for health content</span>}</legend>
            {(a.sources ?? []).map((s, i) => (
              <div key={i} className="jr-repeat-item jr-desk-grid2">
                <TextInput label={`Source ${i + 1} title`} value={s.title} path={`$.sources[${i}].title`} max={200} required className="jr-span-all"
                  onChange={(v) => set('sources', (a.sources ?? []).map((x, j) => (j === i ? { ...x, title: v } : x)))} />
                <TextInput label="Link (https)" value={s.url} path={`$.sources[${i}].url`} onChange={(v) => set('sources', (a.sources ?? []).map((x, j) => (j === i ? { ...x, url: v } : x)))} />
                <TextInput label="Publisher" value={s.publisher} path={`$.sources[${i}].publisher`} max={120} onChange={(v) => set('sources', (a.sources ?? []).map((x, j) => (j === i ? { ...x, publisher: v } : x)))} />
                <TextInput label="Accessed on" type="date" value={s.accessed} path={`$.sources[${i}].accessed`} onChange={(v) => set('sources', (a.sources ?? []).map((x, j) => (j === i ? { ...x, accessed: v } : x)))} />
                <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={() => set('sources', (a.sources ?? []).filter((_, j) => j !== i))}>Remove source</button>
              </div>
            ))}
            <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={(a.sources ?? []).length >= 30} onClick={() => set('sources', [...(a.sources ?? []), { title: '' }])}>Add source</button>
          </fieldset>
        </Section>

        <Section title="Search and sharing" id="ed-seo">
          <div className="jr-desk-grid2">
            <TextInput label="Search title (optional)" value={a.seo?.title} path="$.seo.title" max={70} hint="Defaults to the article title." onChange={(v) => set('seo', { ...(a.seo ?? {}), title: v })} />
            <TextArea label="Search description (optional)" value={a.seo?.description} path="$.seo.description" max={160} rows={2} hint="Defaults to the summary." onChange={(v) => set('seo', { ...(a.seo ?? {}), description: v })} />
          </div>
          <div className="jr-serp" aria-label="Search result preview">
            <span className="jr-serp-url">{site.config.origin.replace(/^https?:\/\//, '')}{site.articlePath(a.slug || 'your-slug')}</span>
            <span className="jr-serp-title">{(a.seo?.title || a.title || 'Article title') + (site.config.seo.title_suffix ?? '')}</span>
            <span className="jr-serp-desc">{a.seo?.description || a.summary || 'Summary…'}</span>
          </div>
          <MediaField label="Social sharing image (optional, defaults to the hero image)" value={a.seo?.social_image} path="$.seo.social_image" caption={false} onChange={(m) => set('seo', { ...(a.seo ?? {}), social_image: m })} />
        </Section>

        <Section title="Notes for reviewers" id="ed-notes">
          <TextArea label="Internal notes (never published)" value={a.editor_notes} path="$.editor_notes" max={2000} rows={3} onChange={(v) => set('editor_notes', v)} />
        </Section>

        <div className="jr-editor-bar">
          <span className="jr-muted jr-small" aria-live="polite">{busy ? 'Saving…' : dirty ? 'Unsaved changes' : status ? `Revision ${base ?? status.latest_revision}` : 'Not saved yet'}</span>
          <div className="jr-row">
            {onCancel && <button type="button" className="jr-btn jr-btn--outline" disabled={busy} onClick={() => { if (!dirty || window.confirm('Discard your unsaved changes?')) onCancel() }}>Cancel</button>}
            <button type="submit" className="jr-btn jr-btn--primary" disabled={busy}>{created.current ? 'Save new revision' : 'Save draft'}</button>
          </div>
        </div>
      </form>
    </IssueContext.Provider>
  )
}
