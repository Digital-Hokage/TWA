'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { describe } from './api'
import { ArticleEditor, newArticle } from './Editor'
import type { Article, PostStatus } from './types'
import { Alert, Dialog, relative, useDesk, type Notice } from './ui'

export function statusLabel(s: PostStatus) {
  if (s.status === 'published') return s.has_unpublished_changes ? 'Published · new draft pending' : 'Published'
  if (s.status === 'unpublished') return 'Unpublished'
  return 'Draft'
}

const who = (id: string, name?: string | null) => (name ? `${name} (${id})` : id)

type Filter = 'all' | 'draft' | 'review' | 'published' | 'unpublished'
type Tab = 'workflow' | 'edit' | 'history'

export function ArticlesView() {
  const { api, can, caps } = useDesk()
  const [posts, setPosts] = useState<PostStatus[] | null>(null)
  const [selected, setSelected] = useState<PostStatus | null>(null)
  const [creating, setCreating] = useState<Article | null>(null)
  const [tab, setTab] = useState<Tab>('workflow')
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [notice, setNotice] = useState<Notice>(null)
  // The article the user most recently chose. Detail responses for any other article arrive late
  // (e.g. the refresh after an approval) and must not replace what the user is now looking at.
  const wanted = useRef<string | null>(null)

  const loadList = useCallback(async () => {
    try { setPosts((await api<{ posts: PostStatus[] }>('/posts')).posts) } catch (e) { setNotice({ kind: 'error', text: describe(e) }) }
  }, [api])
  useEffect(() => { loadList() }, [loadList])

  const refresh = useCallback(async (keep?: string) => {
    await loadList()
    if (keep) {
      const detail = await api<PostStatus>(`/posts/${encodeURIComponent(keep)}?include=content`)
      if (wanted.current === keep) setSelected(detail)
    }
  }, [api, loadList])

  async function open(ext: string, nextTab: Tab = 'workflow') {
    wanted.current = ext
    setCreating(null)
    setNotice(null)
    try {
      const detail = await api<PostStatus>(`/posts/${encodeURIComponent(ext)}?include=content`)
      if (wanted.current !== ext) return
      setSelected(detail)
      setTab(nextTab)
    } catch (e) {
      if (wanted.current === ext) setNotice({ kind: 'error', text: describe(e) })
    }
  }

  const shown = useMemo(() => (posts ?? []).filter((p) => {
    if (filter === 'review' && !p.publish_blockers.includes('review_required')) return false
    if (filter !== 'all' && filter !== 'review' && p.status !== filter) return false
    const t = q.trim().toLowerCase()
    return !t || `${p.title ?? ''} ${p.slug} ${p.external_post_id}`.toLowerCase().includes(t)
  }), [posts, filter, q])

  const counts = useMemo(() => {
    const c = { all: 0, draft: 0, review: 0, published: 0, unpublished: 0 } as Record<Filter, number>
    for (const p of posts ?? []) { c.all++; c[p.status]++; if (p.publish_blockers.includes('review_required')) c.review++ }
    return c
  }, [posts])

  const [layoutChoice, setLayoutChoice] = useState<Article['layout']>('story')
  const [choosing, setChoosing] = useState(false)

  return (
    <div>
      <div className="jr-desk-view-head">
        <h2 tabIndex={-1} className="jr-desk-view-title">Articles</h2>
        {can('posts.create') && (
          <button type="button" className="jr-btn jr-btn--primary jr-btn--sm" onClick={() => setChoosing(true)}>New article</button>
        )}
      </div>
      <Alert notice={notice} onClose={() => setNotice(null)} />

      <div className="jr-desk-grid">
        <div className="jr-desk-side">
          <div className="jr-desk-filters">
            <label className="jr-sr-only" htmlFor="jr-search">Search articles</label>
            <input id="jr-search" className="jr-input" type="search" placeholder="Search title or address" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="jr-chips" role="group" aria-label="Filter by status">
              {(['all', 'draft', 'review', 'published', 'unpublished'] as Filter[]).map((f) => (
                <button key={f} type="button" className="jr-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {{ all: 'All', draft: 'Drafts', review: 'Needs review', published: 'Published', unpublished: 'Unpublished' }[f]} <span className="jr-chip-n">{counts[f]}</span>
                </button>
              ))}
            </div>
          </div>
          <ul className="jr-desk-list" aria-label="Articles">
            {posts === null && <li className="jr-muted">Loading…</li>}
            {posts !== null && shown.length === 0 && <li className="jr-muted">{posts.length === 0 ? 'No articles yet. Create one, or let an agent or the BillBase portal send a draft.' : 'No articles match.'}</li>}
            {shown.map((p) => (
              <li key={p.external_post_id}>
                <button type="button" onClick={() => open(p.external_post_id)} aria-current={selected?.external_post_id === p.external_post_id && !creating ? 'true' : undefined}>
                  <span className="jr-desk-title">{p.title ?? p.slug}</span>
                  <span className="jr-desk-meta">
                    <span className={`jr-desk-chip jr-desk-chip--${p.status}`}>{statusLabel(p)}</span>
                    {p.layout && <span>{caps.layouts.find((l) => l.id === p.layout)?.label ?? p.layout}</span>}
                    <span>rev {p.latest_revision}</span>
                    {p.publish_blockers.includes('review_required') && <span className="jr-desk-chip jr-desk-chip--warn">Needs review</span>}
                    {p.agent_involved && <span title="An agent wrote or edited this article">agent</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="jr-desk-detail">
          {creating ? (
            <>
              <h2>New article</h2>
              <ArticleEditor initial={creating} status={null}
                onCancel={() => setCreating(null)}
                onSaved={async (r) => { setCreating(null); wanted.current = r.status.external_post_id; await refresh(r.status.external_post_id); setTab('workflow'); setNotice({ kind: 'ok', text: `Draft saved (revision ${r.revision}). Preview it, then send it for review or publish.` }) }} />
            </>
          ) : !selected ? (
            <p className="jr-muted">Select an article to edit, preview, review or publish it.</p>
          ) : (
            <Detail key={selected.external_post_id} s={selected} tab={tab} setTab={setTab}
              reload={(t?: Tab) => open(selected.external_post_id, t ?? tab)}
              refresh={() => refresh(selected.external_post_id)} />
          )}
        </div>
      </div>

      <Dialog open={choosing} title="New article" onClose={() => setChoosing(false)}>
        <p>Choose a layout. You can change it later.</p>
        <div className="jr-layout-pick" role="radiogroup" aria-label="Layout">
          {caps.layouts.map((l) => (
            <label key={l.id} className="jr-check jr-layout-option">
              <input type="radio" name="jr-new-layout" checked={layoutChoice === l.id} onChange={() => setLayoutChoice(l.id)} />
              <span><strong>{l.label}</strong><br /><span className="jr-small jr-muted">{{ story: 'A person’s experience in their own words: quotes, photos, a warm palette.', guide: 'Practical, sectioned information with a contents menu, FAQs and checklists.', event: 'What happened at a camp, drive or celebration: date, timeline and gallery.' }[l.id as string] ?? ''}</span></span>
            </label>
          ))}
        </div>
        <div className="jr-row">
          <button type="button" className="jr-btn jr-btn--primary" onClick={() => { setChoosing(false); setSelected(null); wanted.current = null; setCreating(newArticle(caps.site_id, layoutChoice, caps.caller.via === 'session' ? caps.caller.name : '')) }}>Start writing</button>
        </div>
      </Dialog>
    </div>
  )
}

function Detail({ s, tab, setTab, reload, refresh }: { s: PostStatus; tab: Tab; setTab: (t: Tab) => void; reload: (t?: Tab) => void; refresh: () => Promise<void> }) {
  const { api, can, site, caps } = useDesk()
  const [message, setMessage] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const [reviewer, setReviewer] = useState({ name: caps.caller.via === 'session' ? caps.caller.name : '', credentials: '', notes: '' })
  const [reason, setReason] = useState('')
  const [restoring, setRestoring] = useState<Article | null>(null)
  const path = `/posts/${encodeURIComponent(s.external_post_id)}`
  const content = s.content

  async function run(label: string, fn: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      await fn()
      setMessage({ kind: 'ok', text: label })
      await refresh()
    } catch (err) {
      setMessage({ kind: 'error', text: describe(err) })
    } finally {
      setBusy(false)
    }
  }

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: 'workflow', label: 'Preview, review & publish', show: true },
    { id: 'edit', label: 'Edit content', show: can('posts.update') && !!content },
    { id: 'history', label: `History (${s.revisions.length})`, show: true },
  ]

  return (
    <>
      <h2>{s.title}</h2>
      <p className="jr-muted jr-small jr-desk-meta-line">
        {s.external_post_id} · {site.articlePath(s.slug)} · {statusLabel(s)} · latest revision {s.latest_revision}
        {s.published_revision ? ` · public revision ${s.published_revision}` : ''}
        {s.created_by ? ` · created by ${s.created_by_name ?? s.created_by}` : ''}
      </p>
      {s.public_url && <p className="jr-desk-meta-line"><a href={s.public_url} target="_blank" rel="noopener">View public article ↗</a></p>}

      <div className="jr-tabs" role="group" aria-label="Article sections">
        {tabs.filter((t) => t.show).map((t) => (
          <button key={t.id} type="button" className="jr-tab" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      {message && <p className={`jr-alert jr-alert--${message.kind}`} role="status">{message.text}</p>}

      {tab === 'workflow' && (
        <>
          {content?.editor_notes && <div className="jr-desk-box"><strong>Notes from the author:</strong> {String(content.editor_notes)}</div>}

          <div className="jr-desk-box">
            <h3>1 · Preview</h3>
            <p>Opens a private, expiring link to revision {s.latest_revision}. It is never indexed.</p>
            <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={busy || !can('posts.preview')}
              onClick={() => run('Preview link opened in a new tab.', async () => {
                const r = await api<{ url: string }>(`${path}/preview`, { method: 'POST', json: { revision: s.latest_revision } })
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
                        api(`${path}/review`, { method: 'POST', json: { revision: s.latest_revision, decision, reviewer: { name: reviewer.name.trim(), ...(reviewer.credentials.trim() ? { credentials: reviewer.credentials.trim() } : {}) }, ...(reviewer.notes.trim() ? { notes: reviewer.notes.trim() } : {}) } }))}>
                      {decision === 'approved' ? `Approve revision ${s.latest_revision}` : 'Request changes'}
                    </button>
                  ))}
                </div>
              </div>
            ) : <p className="jr-muted">Your role cannot record reviews.</p>}
          </div>

          <div className="jr-desk-box">
            <h3>3 · Publish</h3>
            {s.status === 'published' && s.has_unpublished_changes && <p>Readers see revision {s.published_revision} until revision {s.latest_revision} is published.</p>}
            {s.publish_blockers.length > 0 && <p>Blocked: {s.publish_blockers.map((b) => b.replace('_', ' ')).join(', ')}.</p>}
            {can('posts.publish') ? (
              <div className="jr-row">
                <button type="button" className="jr-btn jr-btn--primary jr-btn--sm" disabled={busy || s.publish_blockers.length > 0}
                  onClick={() => { if (window.confirm(`Publish revision ${s.latest_revision} to ${site.articlePath(s.slug)}?`)) run(`Revision ${s.latest_revision} is live.`, () => api(`${path}/publish`, { method: 'POST', json: { revision: s.latest_revision } })) }}>
                  Publish revision {s.latest_revision}
                </button>
                {s.status === 'published' && (
                  <>
                    <input className="jr-input jr-input--inline" placeholder="Reason for unpublishing" aria-label="Reason for unpublishing" value={reason} onChange={(e) => setReason(e.target.value)} />
                    <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={busy}
                      onClick={() => { if (window.confirm('Take this article offline now?')) run('Article unpublished.', () => api(`${path}/unpublish`, { method: 'POST', json: reason.trim() ? { reason: reason.trim() } : {} })) }}>
                      Unpublish
                    </button>
                  </>
                )}
              </div>
            ) : <p className="jr-muted">Publishing needs the separate publisher token{caps.accounts ? ' or a publisher account' : ''}.</p>}
          </div>
        </>
      )}

      {tab === 'edit' && content && (
        <ArticleEditor initial={{ ...content, featured: s.featured }} status={s}
          onCancel={() => reload('edit')}
          onSaved={async () => { await refresh() }} />
      )}

      {tab === 'history' && (
        <History s={s} onRestore={async (rev) => {
          try {
            const r = await api<{ content: Article }>(`${path}/revisions/${rev}`)
            setRestoring({ ...r.content, featured: s.featured })
          } catch (e) { setMessage({ kind: 'error', text: describe(e) }) }
        }} />
      )}

      <Dialog open={!!restoring} title="Restore an earlier revision" onClose={() => setRestoring(null)} wide>
        {restoring && (
          <>
            <p className="jr-desk-box jr-desk-box--info">This loads the earlier content into the editor. Saving creates revision {s.latest_revision + 1}; nothing in the history is deleted.</p>
            <ArticleEditor initial={restoring} status={s} onCancel={() => setRestoring(null)}
              onSaved={async () => { setRestoring(null); await refresh(); setTab('history') }} />
          </>
        )}
      </Dialog>
    </>
  )
}

function History({ s, onRestore }: { s: PostStatus; onRestore: (rev: number) => void }) {
  const { api, site, can } = useDesk()
  const [entries, setEntries] = useState<{ at: string; actor_id: string; actor_name: string | null; action: string; detail: Record<string, unknown> | null }[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!can('audit.read')) return
    api<{ entries: typeof entries }>(`/audit?post=${encodeURIComponent(s.external_post_id)}&limit=200`).then((r) => setEntries(r.entries)).catch((e) => setError(describe(e)))
  }, [api, can, s.external_post_id])
  const path = `/posts/${encodeURIComponent(s.external_post_id)}`
  return (
    <div className="jr-desk-box">
      <h3>Revision history</h3>
      <p className="jr-hint">Every save is kept. The public article is revision {s.published_revision ?? 'none (not published)'}.</p>
      <ol className="jr-desk-history" reversed>
        {s.revisions.slice().reverse().map((r) => (
          <li key={r.revision}>
            <span><strong>rev {r.revision}</strong> · {who(r.actor_id, r.actor_name)} ({r.actor_role}) · {site.formatDateTime(r.created_at)}
              {r.submitted_by?.agent ? ` · via ${r.submitted_by.agent}` : ''}{r.submitted_by?.portal ? ` · from ${r.submitted_by.portal}` : ''}
              {r.revision === s.published_revision ? ' · live' : ''}</span>
            <span className="jr-row">
              {can('posts.preview') && <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={async () => {
                try {
                  const p = await api<{ url: string }>(`${path}/preview`, { method: 'POST', json: { revision: r.revision } })
                  window.open(p.url, '_blank', 'noopener')
                } catch (e) { setError(describe(e)) }
              }}>Preview</button>}
              {can('posts.update') && r.revision !== s.latest_revision && <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={() => onRestore(r.revision)}>Restore…</button>}
            </span>
          </li>
        ))}
      </ol>
      {s.reviews.length > 0 && (
        <>
          <h3>Reviews</h3>
          <ul className="jr-desk-history">
            {s.reviews.slice().reverse().map((r, i) => (
              <li key={i}>rev {r.revision} · <strong>{r.decision.replace('_', ' ')}</strong> by {r.reviewer_name}{r.reviewer_credentials ? `, ${r.reviewer_credentials}` : ''} · recorded by {who(r.actor_id, r.actor_name)} · {site.formatDateTime(r.created_at)}{r.notes ? ` — “${r.notes}”` : ''}</li>
            ))}
          </ul>
        </>
      )}
      {can('audit.read') && (
        <>
          <h3>Activity</h3>
          {error && <p className="jr-alert jr-alert--error">{error}</p>}
          {entries === null ? <p className="jr-muted">Loading…</p> : (
            <ul className="jr-desk-history">
              {entries.map((e, i) => (
                <li key={i}>{site.formatDateTime(e.at)} · {who(e.actor_id, e.actor_name)} · {e.action.replace('post.', '')}{e.detail && 'revision' in e.detail ? ` rev ${String(e.detail.revision)}` : ''}{e.detail && 'reason' in e.detail && e.detail.reason ? ` — “${String(e.detail.reason)}”` : ''} <span className="jr-muted">({relative(e.at)})</span></li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
