'use client'

import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from 'react'
import type { ResolvedSite } from '../site'
import type { Api, FieldIssue } from './api'
import type { Caps } from './types'

export type Notice = { kind: 'ok' | 'error' | 'warn'; text: string } | null

export type DeskCtx = {
  site: ResolvedSite
  api: Api
  caps: Caps
  can: (permission: string) => boolean
  notify: (n: Notice) => void
  /** Field issues from the last failed save, keyed by JSON path ("$.blocks[2].text"). */
}

export const DeskContext = createContext<DeskCtx | null>(null)
export function useDesk(): DeskCtx {
  const c = useContext(DeskContext)
  if (!c) throw new Error('useDesk() outside the Blog Admin')
  return c
}

/* ── Field issues ── */

export const IssueContext = createContext<{ errors: FieldIssue[]; warnings: FieldIssue[] }>({ errors: [], warnings: [] })
/** Messages for exactly this path (and, with deep, anything below it). */
export function useIssues(path: string, deep = false) {
  const { errors, warnings } = useContext(IssueContext)
  const match = (i: FieldIssue) => i.path === path || (deep && (i.path.startsWith(path + '.') || i.path.startsWith(path + '[')))
  return { errors: errors.filter(match), warnings: warnings.filter(match) }
}

export function Alert({ notice, onClose }: { notice: Notice; onClose?: () => void }) {
  if (!notice) return null
  return (
    <div className={`jr-alert jr-alert--${notice.kind === 'warn' ? 'warn' : notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      {onClose && <button type="button" className="jr-alert-close" onClick={onClose} aria-label="Dismiss message">×</button>}
    </div>
  )
}

type FieldProps = {
  label: string
  path?: string
  hint?: ReactNode
  required?: boolean
  max?: number
  length?: number
  className?: string
  children: (id: string, describedBy: string | undefined, invalid: boolean) => ReactNode
}

/** Label + control + hint + counter + server messages for this path. */
export function Field({ label, path, hint, required, max, length, className, children }: FieldProps) {
  const id = useId()
  const { errors, warnings } = useIssues(path ?? '\u0000')
  const hintId = hint ? `${id}-hint` : ''
  const msgId = errors.length || warnings.length ? `${id}-msg` : ''
  const describedBy = [hintId, msgId].filter(Boolean).join(' ') || undefined
  const over = max !== undefined && length !== undefined && length > max
  return (
    <div className={`jr-field${errors.length ? ' jr-field--invalid' : ''}${className ? ` ${className}` : ''}`}>
      <label htmlFor={id}>
        {label}
        {required && <span className="jr-req" aria-hidden="true"> *</span>}
        {required && <span className="jr-sr-only"> (required)</span>}
      </label>
      {children(id, describedBy, errors.length > 0 || over)}
      <div className="jr-field-foot">
        {hint && <span id={hintId} className="jr-hint">{hint}</span>}
        {max !== undefined && length !== undefined && (
          <span className={`jr-count${over ? ' jr-count--over' : ''}`} aria-live={over ? 'polite' : undefined}>{length}/{max}</span>
        )}
      </div>
      {(errors.length > 0 || warnings.length > 0) && (
        <ul id={msgId} className="jr-field-msgs">
          {errors.map((e, i) => <li key={`e${i}`} className="jr-field-error">{e.message}</li>)}
          {warnings.map((w, i) => <li key={`w${i}`} className="jr-field-warn">{w.message}</li>)}
        </ul>
      )}
    </div>
  )
}

export function TextInput(p: { label: string; value: string | undefined | null; onChange: (v: string) => void; path?: string; max?: number; required?: boolean; hint?: ReactNode; type?: string; placeholder?: string; className?: string; autoComplete?: string }) {
  const v = p.value ?? ''
  return (
    <Field label={p.label} path={p.path} hint={p.hint} required={p.required} max={p.max} length={p.max ? v.length : undefined} className={p.className}>
      {(id, d, invalid) => (
        <input id={id} className="jr-input" type={p.type ?? 'text'} value={v} placeholder={p.placeholder} autoComplete={p.autoComplete ?? 'off'}
          aria-describedby={d} aria-invalid={invalid || undefined} aria-required={p.required || undefined} onChange={(e) => p.onChange(e.target.value)} />
      )}
    </Field>
  )
}

export function TextArea(p: { label: string; value: string | undefined | null; onChange: (v: string) => void; path?: string; max?: number; required?: boolean; hint?: ReactNode; rows?: number; className?: string }) {
  const v = p.value ?? ''
  return (
    <Field label={p.label} path={p.path} hint={p.hint} required={p.required} max={p.max} length={p.max ? v.length : undefined} className={p.className}>
      {(id, d, invalid) => (
        <textarea id={id} className="jr-input jr-textarea" rows={p.rows ?? 3} value={v} aria-describedby={d} aria-invalid={invalid || undefined}
          aria-required={p.required || undefined} onChange={(e) => p.onChange(e.target.value)} />
      )}
    </Field>
  )
}

export function Select<T extends string | number>(p: { label: string; value: T | '' | undefined | null; onChange: (v: string) => void; options: { value: T | ''; label: string }[]; path?: string; hint?: ReactNode; className?: string; required?: boolean }) {
  return (
    <Field label={p.label} path={p.path} hint={p.hint} className={p.className} required={p.required}>
      {(id, d, invalid) => (
        <select id={id} className="jr-input" value={String(p.value ?? '')} aria-describedby={d} aria-invalid={invalid || undefined} onChange={(e) => p.onChange(e.target.value)}>
          {p.options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
        </select>
      )}
    </Field>
  )
}

export function Check(p: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; hint?: ReactNode; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="jr-field jr-field--check">
      <label className="jr-check" htmlFor={id}>
        <input id={id} type="checkbox" checked={p.checked} disabled={p.disabled} onChange={(e) => p.onChange(e.target.checked)} aria-describedby={p.hint ? `${id}-h` : undefined} />
        <span>{p.label}</span>
      </label>
      {p.hint && <span id={`${id}-h`} className="jr-hint">{p.hint}</span>}
    </div>
  )
}

/** A native <dialog> used modally; Escape and the close button both close it and focus returns. */
export function Dialog({ open, title, onClose, children, wide }: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal()
      else d.setAttribute('open', '')
    } else if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} className={`jr-dialog${wide ? ' jr-dialog--wide' : ''}`} aria-labelledby={titleId} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose() }}>
      {open && (
        <div className="jr-dialog-body">
          <div className="jr-dialog-head">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={onClose}>Close</button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  )
}

export function Section({ title, children, id, aside }: { title: string; children: ReactNode; id?: string; aside?: ReactNode }) {
  return (
    <section className="jr-desk-box jr-form-section" aria-labelledby={id ? `${id}-h` : undefined} id={id}>
      <div className="jr-form-section-head">
        <h3 id={id ? `${id}-h` : undefined}>{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

export const bytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

export function relative(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} days ago`
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Deep copy without nulls, empty strings, empty objects or empty arrays (what the API expects). */
export function clean<T>(v: T): T {
  if (Array.isArray(v)) {
    const isEmptyObject = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x as object).length === 0
    return v.map((x) => clean(x)).filter((x) => x !== undefined && x !== null && !isEmptyObject(x)) as unknown as T
  }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const c = clean(x)
      if (c === null || c === undefined || c === '') continue
      if (typeof c === 'object' && !Array.isArray(c) && Object.keys(c as object).length === 0) continue
      out[k] = c
    }
    return out as T
  }
  return v
}
