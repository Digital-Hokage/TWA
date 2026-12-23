'use client'

import { useCallback, useEffect, useState } from 'react'
import { describe } from './api'
import type { StaffUser } from './types'
import { Alert, Select, TextInput, copyText, relative, useDesk, type Notice } from './ui'

const ROLE_HELP: Record<string, string> = {
  admin: 'Everything, plus managing the team.',
  publisher: 'Write, review, publish and unpublish.',
  editor: 'Write and review; cannot publish.',
}

function OneTime({ email, password, onDone }: { email: string; password: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="jr-desk-box jr-otp" role="status">
      <p><strong>One-time password for {email}</strong> — shown only now. Give it to them privately (in person or by phone, not in a group chat). They must choose their own password when they first sign in.</p>
      <p className="jr-otp-value"><code>{password}</code></p>
      <div className="jr-row">
        <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={async () => setCopied(await copyText(password))}>{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className="jr-btn jr-btn--primary jr-btn--sm" onClick={onDone}>I have passed it on</button>
      </div>
    </div>
  )
}

export function TeamView() {
  const { api, caps } = useDesk()
  const [users, setUsers] = useState<StaffUser[] | null>(null)
  const [roles, setRoles] = useState<string[]>(['admin', 'publisher', 'editor'])
  const [notice, setNotice] = useState<Notice>(null)
  const [form, setForm] = useState({ email: '', name: '', role: 'editor' })
  const [otp, setOtp] = useState<{ email: string; password: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await api<{ users: StaffUser[]; roles: string[] }>('/users')
      setUsers(r.users)
      setRoles(r.roles)
    } catch (e) { setNotice({ kind: 'error', text: describe(e) }) }
  }, [api])
  useEffect(() => { load() }, [load])

  async function act(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try { await fn(); await load() } catch (e) { setNotice({ kind: 'error', text: describe(e) }) } finally { setBusy(false) }
  }

  const me = caps.caller.actor
  return (
    <div>
      <h2 tabIndex={-1} className="jr-desk-view-title">Team</h2>
      <p className="jr-muted">Staff accounts for this site’s Blog Admin. Every change records who made it. Agents and the BillBase portal use connector tokens instead (see Connections).</p>
      <Alert notice={notice} onClose={() => setNotice(null)} />
      {otp && <OneTime {...otp} onDone={() => setOtp(null)} />}

      <form className="jr-desk-box" onSubmit={(e) => {
        e.preventDefault()
        act(async () => {
          const r = await api<{ user: StaffUser; one_time_password: string }>('/users', { method: 'POST', json: { email: form.email.trim(), name: form.name.trim(), role: form.role } })
          setOtp({ email: r.user.email, password: r.one_time_password })
          setForm({ email: '', name: '', role: 'editor' })
        })
      }}>
        <h3>Add a person</h3>
        <div className="jr-desk-grid2">
          <TextInput label="Email" type="email" value={form.email} required onChange={(v) => setForm({ ...form, email: v })} autoComplete="off" />
          <TextInput label="Full name" value={form.name} required max={80} onChange={(v) => setForm({ ...form, name: v })} />
          <Select label="Role" value={form.role} onChange={(v) => setForm({ ...form, role: v })} hint={ROLE_HELP[form.role]}
            options={roles.map((r) => ({ value: r, label: r.charAt(0).toUpperCase() + r.slice(1) }))} />
        </div>
        <button type="submit" className="jr-btn jr-btn--primary jr-btn--sm" disabled={busy || !form.email.includes('@') || form.name.trim().length < 2}>Add and create one-time password</button>
      </form>

      <div className="jr-table-wrap" role="region" aria-label="Team members" tabIndex={0}>
        <table className="jr-table">
          <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Last sign-in</th><th scope="col"><span className="jr-sr-only">Actions</span></th></tr></thead>
          <tbody>
            {users === null && <tr><td colSpan={6}>Loading…</td></tr>}
            {users?.map((u) => {
              const self = u.actor_id === me
              return (
                <tr key={u.id}>
                  <td>{u.name}{self ? ' (you)' : ''}<br /><span className="jr-small jr-muted">{u.actor_id}</span></td>
                  <td>{u.email}</td>
                  <td>
                    <label className="jr-sr-only" htmlFor={`role-${u.id}`}>Role for {u.name}</label>
                    <select id={`role-${u.id}`} className="jr-input jr-input--inline" value={u.role} disabled={busy || self}
                      onChange={(e) => { const role = e.target.value; if (window.confirm(`Make ${u.name} ${role}? They will be signed out.`)) act(async () => { await api(`/users/${u.id}`, { method: 'PUT', json: { role } }) }) }}>
                      {roles.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  </td>
                  <td>{u.disabled ? <span className="jr-desk-chip jr-desk-chip--unpublished">Disabled</span> : u.must_change_password ? <span className="jr-desk-chip jr-desk-chip--warn">Awaiting first sign-in</span> : <span className="jr-desk-chip jr-desk-chip--published">Active</span>}</td>
                  <td>{relative(u.last_login_at)}</td>
                  <td className="jr-row">
                    <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={busy}
                      onClick={() => { if (window.confirm(`Reset ${u.name}'s password? They will be signed out and need the new one-time password.`)) act(async () => { const r = await api<{ user: StaffUser; one_time_password: string }>(`/users/${u.id}/reset-password`, { method: 'POST' }); setOtp({ email: r.user.email, password: r.one_time_password }) }) }}>
                      Reset password
                    </button>
                    {!self && (
                      <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={busy}
                        onClick={() => { if (u.disabled || window.confirm(`Disable ${u.name}? They are signed out at once.`)) act(async () => { await api(`/users/${u.id}`, { method: 'PUT', json: { disabled: !u.disabled } }) }) }}>
                        {u.disabled ? 'Enable' : 'Disable'}
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

type Conn = { actor: string; label: string; role: string; kind: 'portal' | 'agent' | 'token'; site_scoped: boolean; last_seen_at: string | null; last_route: string | null; requests: number }

export function ConnectionsView() {
  const { api, caps, site } = useDesk()
  const [data, setData] = useState<{ site_id: string; api_version: string; kit_version: string; schema_versions: string[]; credentials: Conn[]; listing_available: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => { api<NonNullable<typeof data>>('/connections').then(setData).catch((e) => setError(describe(e))) }, [api])
  useEffect(() => { load() }, [load])
  const portals = data?.credentials.filter((c) => c.kind === 'portal') ?? []
  const fresh = (c: Conn) => !!c.last_seen_at && Date.now() - Date.parse(c.last_seen_at) < 7 * 86400e3
  return (
    <div>
      <div className="jr-desk-view-head">
        <h2 tabIndex={-1} className="jr-desk-view-title">Connections</h2>
        <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={load}>Refresh</button>
      </div>
      {error && <p className="jr-alert jr-alert--error" role="alert">{error}</p>}
      {data && (
        <>
          <div className="jr-desk-box">
            <h3>This site’s connector</h3>
            <dl className="jr-dl">
              <dt>Site ID</dt><dd><code>{data.site_id}</code></dd>
              <dt>API</dt><dd><code>{site.config.origin}{site.apiPath}</code> · {data.api_version}</dd>
              <dt>Schema versions</dt><dd>{data.schema_versions.join(', ')} · <a href={site.config.paths.schema ?? '#'} target="_blank" rel="noopener">JSON Schema</a></dd>
              <dt>Kit</dt><dd>journal-kit {data.kit_version}</dd>
            </dl>
          </div>
          <div className="jr-desk-box">
            <h3>BillBase Blog Portal</h3>
            {portals.length === 0 ? (
              <p>Not paired. Issue a site-scoped <strong>publisher</strong> (or editor) token labelled for the portal, add it to the server settings, and enter it with the site ID and API address in the portal. Agents should use their own draft-only tokens.</p>
            ) : portals.map((p) => (
              <p key={p.actor}><span className={`jr-desk-chip ${fresh(p) ? 'jr-desk-chip--published' : p.last_seen_at ? 'jr-desk-chip--warn' : 'jr-desk-chip--unpublished'}`}>{fresh(p) ? 'Connected' : p.last_seen_at ? 'Idle' : 'Never connected'}</span>{' '}
                <strong>{p.label}</strong> ({p.role}{p.site_scoped ? `, scoped to ${data.site_id}` : ', NOT site-scoped'}) · last seen {relative(p.last_seen_at)}{p.last_route ? ` · ${p.last_route}` : ''}</p>
            ))}
          </div>
          <div className="jr-table-wrap" role="region" aria-label="Connector credentials" tabIndex={0}>
            <table className="jr-table">
              <thead><tr><th scope="col">Credential</th><th scope="col">Role</th><th scope="col">Kind</th><th scope="col">Scope</th><th scope="col">Last seen</th><th scope="col">Requests</th></tr></thead>
              <tbody>
                {!data.listing_available && <tr><td colSpan={6}>This site’s credentials adapter does not list credentials.</td></tr>}
                {data.credentials.map((c) => (
                  <tr key={c.actor}>
                    <td>{c.label}<br /><span className="jr-small jr-muted">{c.actor}</span></td>
                    <td>{c.role}{c.role === 'agent' ? ' (draft-only)' : ''}</td>
                    <td>{c.kind}</td>
                    <td>{c.site_scoped ? data.site_id : <span className="jr-desk-chip jr-desk-chip--warn">any site</span>}</td>
                    <td>{relative(c.last_seen_at)}{c.last_route ? <><br /><span className="jr-small jr-muted">{c.last_route}</span></> : null}</td>
                    <td>{c.requests}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="jr-hint">Tokens are never shown here; the server keeps only their SHA-256 digests. Signed in as {caps.caller.name} ({caps.caller.role}).</p>
        </>
      )}
    </div>
  )
}

const ACTION_LABEL: Record<string, string> = {
  'post.create': 'created a draft', 'post.update': 'saved a revision', 'post.review': 'recorded a review', 'post.publish': 'published',
  'post.unpublish': 'unpublished', 'post.preview': 'opened a preview link', 'post.feature': 'changed the featured story',
  'user.create': 'added an account', 'user.update': 'changed an account', 'user.password_reset': 'reset a password', 'user.password_change': 'changed their password',
  'session.sign_in': 'signed in', 'session.sign_out': 'signed out', 'session.sign_in_failed': 'failed to sign in', 'media.upload': 'uploaded an image',
}

export function ActivityView() {
  const { api, site } = useDesk()
  const [entries, setEntries] = useState<{ at: string; actor_id: string; actor_name: string | null; action: string; subject: string | null; detail: Record<string, unknown> | null }[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api<{ entries: NonNullable<typeof entries> }>('/audit?limit=300').then((r) => setEntries(r.entries)).catch((e) => setError(describe(e))) }, [api])
  return (
    <div>
      <h2 tabIndex={-1} className="jr-desk-view-title">Activity</h2>
      <p className="jr-muted">Newest first. Every change to articles, accounts and media records who made it.</p>
      {error && <p className="jr-alert jr-alert--error" role="alert">{error}</p>}
      <div className="jr-table-wrap" role="region" aria-label="Activity log" tabIndex={0}>
        <table className="jr-table">
          <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Item</th></tr></thead>
          <tbody>
            {entries === null && !error && <tr><td colSpan={4}>Loading…</td></tr>}
            {entries?.map((e, i) => (
              <tr key={i}>
                <td>{site.formatDateTime(e.at)}<br /><span className="jr-small jr-muted">{relative(e.at)}</span></td>
                <td>{e.actor_name ?? e.actor_id}{e.actor_name && <><br /><span className="jr-small jr-muted">{e.actor_id}</span></>}</td>
                <td>{ACTION_LABEL[e.action] ?? e.action}{e.detail && 'revision' in e.detail ? ` (rev ${String(e.detail.revision)})` : ''}{e.detail && 'role' in e.detail ? ` · ${String(e.detail.role)}` : ''}</td>
                <td><span className="jr-small">{e.subject}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
