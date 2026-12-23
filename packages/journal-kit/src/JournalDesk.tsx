'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { contract } from './contract'
import { JournalSiteProvider, useJournalSite } from './context'
import type { SiteConfig } from './site'
import { DeskError, describe, makeApi } from './desk/api'
import { ArticlesView } from './desk/Articles'
import { ActivityView, ConnectionsView, TeamView } from './desk/Admin'
import { MediaPage } from './desk/Media'
import type { Caps } from './desk/types'
import { Alert, DeskContext, Dialog, TextInput, type Notice } from './desk/ui'

/**
 * The Blog Admin ({desk}). Staff sign in with their own email and password (when the site has
 * staff accounts) or with a connector token. Either way the browser talks only to this site's
 * own API base, with the same versioned contract agents and the BillBase portal use. The
 * session token lives in sessionStorage: closing the tab signs out.
 */

type Stored = { kind: 'session' | 'token'; token: string }
type View = 'articles' | 'media' | 'team' | 'connections' | 'activity'

const MIN_PASSWORD = (contract as unknown as { accounts?: { password_min_length?: number } }).accounts?.password_min_length ?? 12

function readStored(key: string): Stored | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    if (raw.startsWith('{')) return JSON.parse(raw) as Stored
    return { kind: raw.startsWith('jks_') ? 'session' : 'token', token: raw }
  } catch {
    return null
  }
}

function ChangePassword({ current, onDone, onCancel, required }: { current?: string; onDone: (token: string) => void; onCancel?: () => void; required?: boolean }) {
  const site = useJournalSite()
  const [cur, setCur] = useState(current ?? '')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const stored = readStored(`${site.storagePrefix}-desk-token`)
  const api = useMemo(() => makeApi(site.apiPath, () => stored?.token ?? '', () => undefined), [site.apiPath, stored?.token])
  const short = pw.length > 0 && pw.length < MIN_PASSWORD
  const mismatch = pw2.length > 0 && pw !== pw2
  return (
    <form className="jr-desk-card jr-desk-signin" onSubmit={async (e) => {
      e.preventDefault()
      if (short || mismatch || !pw) return
      setBusy(true)
      setNotice(null)
      try {
        const r = await api<{ token: string }>('/session/password', { method: 'POST', json: { current_password: cur, new_password: pw } })
        onDone(r.token)
      } catch (err) {
        setNotice({ kind: 'error', text: describe(err) })
      } finally {
        setBusy(false)
      }
    }}>
      {required && <p>You signed in with a one-time password. Choose your own password to continue.</p>}
      <Alert notice={notice} />
      {current === undefined && <TextInput label="Current password" type="password" value={cur} onChange={setCur} required autoComplete="current-password" />}
      <TextInput label="New password" type="password" value={pw} onChange={setPw} required autoComplete="new-password"
        hint={short ? `At least ${MIN_PASSWORD} characters.` : `At least ${MIN_PASSWORD} characters. A few unrelated words work well; a password manager is best.`} />
      <TextInput label="Repeat new password" type="password" value={pw2} onChange={setPw2} required autoComplete="new-password" hint={mismatch ? 'The passwords do not match.' : undefined} />
      <div className="jr-row">
        <button type="submit" className="jr-btn jr-btn--primary" disabled={busy || short || mismatch || !pw || !pw2}>{busy ? 'Saving…' : 'Set password'}</button>
        {onCancel && <button type="button" className="jr-btn jr-btn--outline" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}

function Desk() {
  const site = useJournalSite()
  const TOKEN_KEY = `${site.storagePrefix}-desk-token`
  const [stored, setStored] = useState<Stored | null>(null)
  const [caps, setCaps] = useState<Caps | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [mustChange, setMustChange] = useState<{ password?: string } | null>(null)
  const [accounts, setAccounts] = useState<boolean | null>(null)
  const [useToken, setUseToken] = useState(false)
  const [form, setForm] = useState({ email: '', password: '', token: '' })
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<View>('articles')
  const [pwDialog, setPwDialog] = useState(false)
  const tokenRef = useRef('')
  tokenRef.current = stored?.token ?? ''

  const save = useCallback((s: Stored | null) => {
    if (s) sessionStorage.setItem(TOKEN_KEY, s.kind === 'token' ? s.token : JSON.stringify(s))
    else sessionStorage.removeItem(TOKEN_KEY)
    setStored(s)
  }, [TOKEN_KEY])

  const signOut = useCallback((message?: string) => {
    save(null)
    setCaps(null)
    setMustChange(null)
    setNotice(message ? { kind: 'warn', text: message } : null)
  }, [save])

  const api = useMemo(() => makeApi(site.apiPath, () => tokenRef.current, () => signOut('Your session has ended. Sign in again.')), [site.apiPath, signOut])

  const loadCaps = useCallback(async () => {
    try {
      setCaps(await api<Caps>('/capabilities'))
      setMustChange(null)
    } catch (e) {
      if (e instanceof DeskError && e.code === 'password_change_required') setMustChange({})
      else if (!(e instanceof DeskError && e.status === 401)) setNotice({ kind: 'error', text: describe(e) })
    }
  }, [api])

  // Restore a sign-in from this tab, and find out whether staff accounts exist here.
  useEffect(() => {
    const s = readStored(TOKEN_KEY)
    if (s) { tokenRef.current = s.token; setStored(s); loadCaps() }
    fetch(`${site.apiPath}/session`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}', cache: 'no-store' })
      // Read the body too: an unread response stays open in the browser.
      .then(async (r) => { await r.text().catch(() => ''); setAccounts(r.status === 422) })
      .catch(() => setAccounts(false))
  }, [TOKEN_KEY, site.apiPath, loadCaps])

  useEffect(() => {
    const fromHash = () => { const v = location.hash.replace('#', '') as View; if (['articles', 'media', 'team', 'connections', 'activity'].includes(v)) setView(v) }
    fromHash()
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  }, [])

  async function signInWithPassword(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      const r = await api<{ token: string; user: { must_change_password: boolean } }>('/session', { method: 'POST', json: { email: form.email.trim(), password: form.password } })
      tokenRef.current = r.token
      save({ kind: 'session', token: r.token })
      if (r.user.must_change_password) setMustChange({ password: form.password })
      else await loadCaps()
      setForm({ email: form.email, password: '', token: '' })
    } catch (err) {
      setNotice({ kind: 'error', text: describe(err) })
    } finally {
      setBusy(false)
    }
  }

  async function signInWithToken(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    const t = form.token.trim()
    try {
      tokenRef.current = t
      const c = await api<Caps>('/capabilities')
      save({ kind: 'token', token: t })
      setCaps(c)
      setForm({ ...form, token: '' })
    } catch (err) {
      tokenRef.current = ''
      setNotice({ kind: 'error', text: describe(err) })
    } finally {
      setBusy(false)
    }
  }

  function go(v: View) {
    setView(v)
    history.replaceState(null, '', `#${v}`)
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.jr-desk-view-title')?.focus())
  }

  /* ── Signed out / first sign-in ── */
  if (!stored || !caps) {
    return (
      <section className="jr-desk jr-root">
        <div className="jr-wrap jr-wrap--narrow">
          <p className="jr-eyebrow">Blog Admin · staff only</p>
          <h1>{site.config.journal_name} desk</h1>
          {mustChange && stored ? (
            <ChangePassword required current={mustChange.password}
              onDone={async (token) => { tokenRef.current = token; save({ kind: 'session', token }); setMustChange(null); setNotice({ kind: 'ok', text: 'Password set. Welcome!' }); await loadCaps() }}
              onCancel={() => signOut()} />
          ) : (
            <>
              <p className="jr-landing-text jr-desk-intro">{site.copy('desk_text')}</p>
              <Alert notice={notice} />
              {accounts === null ? (
                <p className="jr-desk-card jr-muted" role="status">Loading sign-in…</p>
              ) : accounts && !useToken ? (
                <form id="desk-signin-form" onSubmit={signInWithPassword} className="jr-desk-card jr-desk-signin">
                  <TextInput label="Email" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} required autoComplete="username" />
                  <TextInput label="Password" type="password" value={form.password} onChange={(v) => setForm({ ...form, password: v })} required autoComplete="current-password"
                    hint="Forgot it? Ask an admin to reset it; you will get a one-time password." />
                  <button type="submit" className="jr-btn jr-btn--primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
                  <p className="jr-small"><button type="button" className="jr-link-btn" onClick={() => { setUseToken(true); setNotice(null) }}>Use a connector token instead</button></p>
                </form>
              ) : (
                <form id="desk-token-form" onSubmit={signInWithToken} className="jr-desk-card jr-desk-signin">
                  <div className="jr-field">
                    <label htmlFor="desk-token">Connector token</label>
                    <input id="desk-token" type="password" className="jr-input" autoComplete="off" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} required minLength={24} />
                    <span className="jr-hint">Kept in this browser tab only. Closing the tab signs you out.</span>
                  </div>
                  <button type="submit" className="jr-btn jr-btn--primary" disabled={busy}>Open desk</button>
                  {accounts && <p className="jr-small"><button type="button" className="jr-link-btn" onClick={() => { setUseToken(false); setNotice(null) }}>Sign in with email and password</button></p>}
                </form>
              )}
            </>
          )}
        </div>
      </section>
    )
  }

  const can = (p: string) => caps.caller.permissions.includes(p)
  const views: { id: View; label: string; show: boolean }[] = [
    { id: 'articles', label: 'Articles', show: true },
    { id: 'media', label: 'Media', show: !!caps.uploads && can('media.read') },
    { id: 'team', label: 'Team', show: caps.accounts && can('users.manage') },
    { id: 'connections', label: 'Connections', show: can('connections.read') },
    { id: 'activity', label: 'Activity', show: can('audit.read') },
  ]
  const current = views.find((v) => v.id === view && v.show) ? view : 'articles'

  return (
    <DeskContext.Provider value={{ site, api, caps, can, notify: setNotice }}>
      <section className="jr-desk jr-root">
        <div className="jr-wrap">
          <div className="jr-desk-head">
            <div>
              <p className="jr-eyebrow">{site.config.journal_name} desk · {caps.site_id}</p>
              <h1>Blog Admin</h1>
              <p className="jr-muted jr-small">Signed in as <strong>{caps.caller.name}</strong> ({caps.caller.role}){caps.caller.via === 'token' ? ' · connector token' : ''}</p>
            </div>
            <div className="jr-row">
              {caps.caller.via === 'session' && <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={() => setPwDialog(true)}>Change password</button>}
              <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={async () => {
                if (stored.kind === 'session') await api('/session', { method: 'DELETE' }).catch(() => null)
                signOut()
              }}>Sign out</button>
            </div>
          </div>

          <nav className="jr-desk-nav" aria-label="Blog Admin">
            {views.filter((v) => v.show).map((v) => (
              <button key={v.id} type="button" className="jr-desk-nav-item" aria-current={current === v.id ? 'page' : undefined} onClick={() => go(v.id)}>{v.label}</button>
            ))}
          </nav>

          <Alert notice={notice} onClose={() => setNotice(null)} />

          {current === 'articles' && <ArticlesView />}
          {current === 'media' && <MediaPage />}
          {current === 'team' && <TeamView />}
          {current === 'connections' && <ConnectionsView />}
          {current === 'activity' && <ActivityView />}
        </div>
      </section>
      <Dialog open={pwDialog} title="Change your password" onClose={() => setPwDialog(false)}>
        <ChangePassword onCancel={() => setPwDialog(false)} onDone={(token) => { tokenRef.current = token; save({ kind: 'session', token }); setPwDialog(false); setNotice({ kind: 'ok', text: 'Password changed. Your other sessions were signed out.' }) }} />
      </Dialog>
    </DeskContext.Provider>
  )
}

/** The Blog Admin page ({desk}). */
export default function JournalDesk({ site }: { site: SiteConfig }) {
  return (
    <JournalSiteProvider site={site}>
      <Desk />
    </JournalSiteProvider>
  )
}
