'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { contract, HERO_STYLES, LAYOUTS, PALETTES, type HeroStyle, type Layout, type Palette } from './contract'
import { JournalSiteProvider, useJournalSite } from './context'
import type { SiteConfig } from './site'

/**
 * Editorial desk for the site's staff. Talks to the same versioned connector API as agents,
 * using the staff member's own token (editor or publisher). The token is kept in
 * sessionStorage only and is sent solely to this site's own API base.
 */

type Status = {
  external_post_id: string
  slug: string
  title: string | null
  layout: Layout | null
  status: 'draft' | 'published' | 'unpublished'
  latest_revision: number
  published_revision: number | null
  has_unpublished_changes: boolean
  public_url: string | null
  featured: boolean
  agent_involved: boolean
  review: {
    required: boolean
    health_content: boolean
    reason: string
    latest_revision_decision: { decision: string; reviewer_name: string; reviewer_credentials: string | null; notes: string | null; reviewed_at: string } | null
  }
  publish_blockers: string[]
  revisions: { revision: number; actor_id: string; actor_role: string; created_at: string; submitted_by: Record<string, string> | null }[]
  updated_at: string
  content?: Record<string, unknown> & { palette?: Palette | null; layout?: Layout; hero?: { style?: HeroStyle | null; image?: unknown; kicker?: string | null }; editor_notes?: string | null }
}

type Caps = { caller: { actor: string; role: string; permissions: string[] }; site_id: string }

async function call(base: string, token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    cache: 'no-store',
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.ok) {
    const e = json?.error
    const fields = Array.isArray(e?.fields) ? ' ' + e.fields.map((f: { path: string; message: string }) => `${f.path}: ${f.message}`).join(' · ') : ''
    throw new Error(`${e?.message ?? `Request failed (${res.status})`}${fields}`)
  }
  return json.data
}

function statusLabel(s: Status) {
  if (s.status === 'published') return s.has_unpublished_changes ? 'Published · new draft pending' : 'Published'
  if (s.status === 'unpublished') return 'Unpublished'
  return 'Draft'
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function Desk() {
  const site = useJournalSite()
  const TOKEN_KEY = `${site.storagePrefix}-desk-token`
  const api = useCallback((token: string, path: string, init: RequestInit = {}) => call(site.apiPath, token, path, init), [site])
  const [token, setToken] = useState<string>('')
  const [input, setInput] = useState('')
  const [caps, setCaps] = useState<Caps | null>(null)
  const [posts, setPosts] = useState<Status[]>([])
  const [selected, setSelected] = useState<Status | null>(null)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [reviewer, setReviewer] = useState({ name: '', credentials: '', notes: '' })
  const [overrides, setOverrides] = useState<{ layout: string; palette: string; hero: string; featured: boolean }>({ layout: '', palette: '', hero: '', featured: false })
  const [reason, setReason] = useState('')

  // The article the user most recently chose. Detail responses for any other article arrive late
  // (e.g. the refresh after an approval) and must not replace what the user is now looking at.
  const wanted = useRef<string | null>(null)

  const can = (p: string) => caps?.caller.permissions.includes(p) ?? false

  const refresh = useCallback(async (t: string, keep?: string) => {
    const [c, list] = await Promise.all([api(t, '/capabilities'), api(t, '/posts')])
    setCaps(c)
    setPosts(list.posts)
    if (keep) {
      const detail: Status = await api(t, `/posts/${encodeURIComponent(keep)}?include=content`)
      if (wanted.current === keep) setSelected(detail)
    }
  }, [api])

  useEffect(() => {
    const saved = sessionStorage.getItem(TOKEN_KEY)
    if (saved) {
      setToken(saved)
      refresh(saved).catch((e) => setMessage({ kind: 'error', text: e.message }))
    }
  }, [refresh, TOKEN_KEY])

  async function connect(e: React.FormEvent) {
    e.preventDefault()
    setMessage(null)
    try {
      await refresh(input.trim())
      setToken(input.trim())
      sessionStorage.setItem(TOKEN_KEY, input.trim())
      setInput('')
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message })
    }
  }

  function signOut() {
    wanted.current = null
    sessionStorage.removeItem(TOKEN_KEY)
    setToken('')
    setCaps(null)
    setPosts([])
    setSelected(null)
  }

  async function open(ext: string) {
    wanted.current = ext
    setMessage(null)
    try {
      const detail: Status = await api(token, `/posts/${encodeURIComponent(ext)}?include=content`)
      if (wanted.current !== ext) return
      setSelected(detail)
      setOverrides({
        layout: (detail.content?.layout as string) ?? '',
        palette: (detail.content?.palette as string) ?? '',
        hero: (detail.content?.hero?.style as string) ?? '',
        featured: detail.featured,
      })
    } catch (err) {
      if (wanted.current === ext) setMessage({ kind: 'error', text: (err as Error).message })
    }
  }

  async function run(label: string, fn: () => Promise<unknown>) {
    if (busy || !selected) return
    setBusy(true)
    setMessage(null)
    try {
      await fn()
      setMessage({ kind: 'ok', text: label })
      await refresh(token, selected.external_post_id)
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const s = selected
  const path = s ? `/posts/${encodeURIComponent(s.external_post_id)}` : ''

  if (!token || !caps) {
    return (
      <section className="jr-desk jr-root">
        <div className="jr-wrap jr-wrap--narrow">
          <p className="jr-eyebrow">Staff only</p>
          <h1>{site.config.journal_name} desk</h1>
          <p className="jr-landing-text jr-desk-intro">{site.copy('desk_text')}</p>
          {message && <p className={`jr-alert jr-alert--${message.kind}`} role="alert">{message.text}</p>}
          <form onSubmit={connect} className="jr-desk-card jr-desk-signin">
            <div className="jr-field">
              <label htmlFor="desk-token">Connector token</label>
              <input id="desk-token" type="password" className="jr-input" autoComplete="off" value={input} onChange={(e) => setInput(e.target.value)} required minLength={24} />
              <span className="jr-hint">Kept in this browser tab only. Closing the tab signs you out.</span>
            </div>
            <button type="submit" className="jr-btn jr-btn--primary">Open desk</button>
          </form>
        </div>
      </section>
    )
  }

  const content = s?.content
  return (
    <section className="jr-desk jr-root">
      <div className="jr-wrap">
        <div className="jr-desk-head">
          <div>
            <p className="jr-eyebrow">{site.config.journal_name} desk · {caps.site_id}</p>
            <h1>Articles</h1>
            <p className="jr-muted jr-small">Signed in as <strong>{caps.caller.actor}</strong> ({caps.caller.role})</p>
          </div>
          <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={signOut}>Sign out</button>
        </div>

        {message && <p className={`jr-alert jr-alert--${message.kind}`} role="status">{message.text}</p>}

        <div className="jr-desk-grid">
          <ul className="jr-desk-list" aria-label="Articles">
            {posts.length === 0 && <li className="jr-muted">No articles yet. Agents create drafts through the connector API.</li>}
            {posts.map((p) => (
              <li key={p.external_post_id}>
                <button type="button" onClick={() => open(p.external_post_id)} aria-current={s?.external_post_id === p.external_post_id ? 'true' : undefined}>
                  <span className="jr-desk-title">{p.title ?? p.slug}</span>
                  <span className="jr-desk-meta">
                    <span className={`jr-desk-chip jr-desk-chip--${p.status}`}>{statusLabel(p)}</span>
                    {p.layout && <span>{site.layoutLabel(p.layout)}</span>}
                    <span>rev {p.latest_revision}</span>
                    {p.publish_blockers.includes('review_required') && <span className="jr-desk-chip jr-desk-chip--warn">Needs review</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <div className="jr-desk-detail">
            {!s ? (
              <p className="jr-muted">Select an article to preview, review or publish it.</p>
            ) : (
              <>
                <h2>{s.title}</h2>
                <p className="jr-muted jr-small jr-desk-meta-line">
                  {s.external_post_id} · {site.articlePath(s.slug)} · {statusLabel(s)} · latest revision {s.latest_revision}
                  {s.published_revision ? ` · public revision ${s.published_revision}` : ''}
                </p>
                {s.public_url && <p className="jr-desk-meta-line"><a href={s.public_url} target="_blank" rel="noopener">View public article ↗</a></p>}

                {content?.editor_notes && (
                  <div className="jr-desk-box"><strong>Notes from the author:</strong> {String(content.editor_notes)}</div>
                )}

                <div className="jr-desk-box">
                  <h3>1 · Preview</h3>
                  <p>Opens a private, expiring link to revision {s.latest_revision}. It is never indexed.</p>
                  <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={busy || !can('posts.preview')}
                    onClick={() => run('Preview link opened in a new tab.', async () => {
                      const r = await api(token, `${path}/preview`, { method: 'POST', body: JSON.stringify({ revision: s.latest_revision }) })
                      window.open(r.url, '_blank', 'noopener')
                    })}>
                    Preview revision {s.latest_revision}
                  </button>
                </div>

                <div className="jr-desk-box">
                  <h3>2 · Review</h3>
                  <p>{s.review.reason}</p>
                  {s.review.latest_revision_decision && (
                    <p><strong>Revision {s.latest_revision}:</strong> {s.review.latest_revision_decision.decision.replace('_', ' ')} by {s.review.latest_revision_decision.reviewer_name}
                      {s.review.latest_revision_decision.reviewer_credentials ? `, ${s.review.latest_revision_decision.reviewer_credentials}` : ''}</p>
                  )}
                  {can('posts.review') ? (
                    <div className="jr-desk-grid2">
                      <div className="jr-field"><label htmlFor="rv-name">Reviewer name (shown publicly)</label>
                        <input id="rv-name" className="jr-input" value={reviewer.name} onChange={(e) => setReviewer({ ...reviewer, name: e.target.value })} /></div>
                      <div className="jr-field"><label htmlFor="rv-cred">Credentials {s.review.health_content ? '(recommended for health content)' : '(optional)'}</label>
                        <input id="rv-cred" className="jr-input" placeholder={site.copy('reviewer_credentials_placeholder')} value={reviewer.credentials} onChange={(e) => setReviewer({ ...reviewer, credentials: e.target.value })} /></div>
                      <div className="jr-field jr-span-all"><label htmlFor="rv-notes">Notes (internal)</label>
                        <textarea id="rv-notes" className="jr-input jr-textarea" value={reviewer.notes} onChange={(e) => setReviewer({ ...reviewer, notes: e.target.value })} /></div>
                      <div className="jr-row">
                        {(['approved', 'changes_requested'] as const).map((decision) => (
                          <button key={decision} type="button" className={`jr-btn jr-btn--sm ${decision === 'approved' ? 'jr-btn--primary' : 'jr-btn--outline'}`} disabled={busy || reviewer.name.trim().length < 2}
                            onClick={() => run(decision === 'approved' ? `Revision ${s.latest_revision} approved.` : 'Changes requested.', () =>
                              api(token, `${path}/review`, { method: 'POST', body: JSON.stringify({ revision: s.latest_revision, decision, reviewer: { name: reviewer.name.trim(), ...(reviewer.credentials.trim() ? { credentials: reviewer.credentials.trim() } : {}) }, ...(reviewer.notes.trim() ? { notes: reviewer.notes.trim() } : {}) }) }))}>
                            {decision === 'approved' ? `Approve revision ${s.latest_revision}` : 'Request changes'}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : <p className="jr-muted">Your token cannot record reviews.</p>}
                </div>

                {content && can('posts.update') && (
                  <div className="jr-desk-box">
                    <h3>Presentation (overrides the layout defaults)</h3>
                    <p>Saving creates a new revision{s.review.required ? ', which needs approval again' : ''}.</p>
                    <div className="jr-desk-grid2">
                      <div className="jr-field"><label htmlFor="ov-layout">Layout</label>
                        <select id="ov-layout" className="jr-input" value={overrides.layout} onChange={(e) => setOverrides({ ...overrides, layout: e.target.value })}>
                          {LAYOUTS.map((l) => <option key={l} value={l}>{site.layoutLabel(l)}</option>)}
                        </select></div>
                      <div className="jr-field"><label htmlFor="ov-palette">Palette</label>
                        <select id="ov-palette" className="jr-input" value={overrides.palette} onChange={(e) => setOverrides({ ...overrides, palette: e.target.value })}>
                          <option value="">Layout default</option>{PALETTES.map((p) => <option key={p} value={p}>{cap(p)}</option>)}
                        </select></div>
                      <div className="jr-field"><label htmlFor="ov-hero">Hero</label>
                        <select id="ov-hero" className="jr-input" value={overrides.hero} onChange={(e) => setOverrides({ ...overrides, hero: e.target.value })}>
                          <option value="">Layout default</option>{HERO_STYLES.map((h) => <option key={h} value={h}>{contract.hero_styles[h].label}</option>)}
                        </select></div>
                      {can('posts.feature') && (
                        <div className="jr-field jr-field--end">
                          <label className="jr-check">
                            <input type="checkbox" checked={overrides.featured} onChange={(e) => setOverrides({ ...overrides, featured: e.target.checked })} /> Featured story on {site.journalPath}/
                          </label>
                        </div>
                      )}
                    </div>
                    <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={busy}
                      onClick={() => run('Presentation saved as a new revision.', () => {
                        const { palette: _p, hero, ...rest } = content as Record<string, unknown> & { hero?: Record<string, unknown> }
                        const body: Record<string, unknown> = {
                          ...rest,
                          layout: overrides.layout,
                          ...(overrides.palette ? { palette: overrides.palette } : {}),
                          hero: Object.fromEntries(Object.entries({ ...(hero ?? {}), style: overrides.hero || null }).filter(([, v]) => v !== null && v !== undefined)),
                          base_revision: s.latest_revision,
                          ...(can('posts.feature') ? { featured: overrides.featured } : {}),
                        }
                        for (const k of Object.keys(body)) if (body[k] === null) delete body[k]
                        return api(token, path, { method: 'PUT', body: JSON.stringify(body) })
                      })}>
                      Save presentation
                    </button>
                  </div>
                )}

                <div className="jr-desk-box">
                  <h3>3 · Publish</h3>
                  {s.publish_blockers.length > 0 && <p>Blocked: {s.publish_blockers.map((b) => b.replace('_', ' ')).join(', ')}.</p>}
                  {can('posts.publish') ? (
                    <div className="jr-row">
                      <button type="button" className="jr-btn jr-btn--primary jr-btn--sm" disabled={busy || s.publish_blockers.length > 0}
                        onClick={() => { if (window.confirm(`Publish revision ${s.latest_revision} to ${site.articlePath(s.slug)}?`)) run(`Revision ${s.latest_revision} is live.`, () => api(token, `${path}/publish`, { method: 'POST', body: JSON.stringify({ revision: s.latest_revision }) })) }}>
                        Publish revision {s.latest_revision}
                      </button>
                      {s.status === 'published' && (
                        <>
                          <input className="jr-input jr-input--inline" placeholder="Reason for unpublishing" aria-label="Reason for unpublishing" value={reason} onChange={(e) => setReason(e.target.value)} />
                          <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={busy}
                            onClick={() => { if (window.confirm('Take this article offline now?')) run('Article unpublished.', () => api(token, `${path}/unpublish`, { method: 'POST', body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}) })) }}>
                            Unpublish
                          </button>
                        </>
                      )}
                    </div>
                  ) : <p className="jr-muted">Publishing needs the separate publisher token.</p>}
                </div>

                <details className="jr-desk-box">
                  <summary><strong>Revision history</strong></summary>
                  <ol className="jr-desk-history">
                    {s.revisions.map((r) => (
                      <li key={r.revision}>rev {r.revision} · {r.actor_id} ({r.actor_role}) · {site.formatDateTime(r.created_at)}
                        {r.submitted_by?.agent ? ` · via ${r.submitted_by.agent}` : ''}</li>
                    ))}
                  </ol>
                </details>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

/** The editorial desk page ({desk}): staff sign in with their own token to preview, review and publish. */
export default function JournalDesk({ site }: { site: SiteConfig }) {
  return (
    <JournalSiteProvider site={site}>
      <Desk />
    </JournalSiteProvider>
  )
}
