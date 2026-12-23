'use client'

import { useEffect, useRef } from 'react'
import { CONTACT } from '../lib/constants'
import type { FieldProblem, SendError } from '../lib/forms'

/** Hidden from people and assistive tech; bots that fill every field reveal themselves. */
export function Honeypot({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div data-honeypot aria-hidden="true" style={{ position: 'absolute', left: '-10000px', top: 'auto', width: 1, height: 1, overflow: 'hidden' }}>
      <label>
        Leave this field empty
        <input type="text" name="botcheck" tabIndex={-1} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  )
}

/** One list of what to fix, linked to each field; focused when it appears. */
export function ErrorSummary({ problems }: { problems: FieldProblem[] }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (problems.length) ref.current?.focus() }, [problems])
  if (!problems.length) return null
  return (
    <div ref={ref} tabIndex={-1} className="form-message error" role="alert" data-testid="form-errors">
      <p style={{ fontWeight: 600, marginBottom: '0.35rem' }}>
        Please check {problems.length === 1 ? 'this field' : `these ${problems.length} fields`}:
      </p>
      <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
        {problems.map((p) => (
          <li key={p.id}>
            <a href={`#${p.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(p.id)?.focus() }}>{p.label}</a>: {p.message}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The send failed: say why, keep the visitor's input, and offer a retry and an email fallback. */
export function SendFailed({ error, onRetry, mailto, what }: { error: SendError | null; onRetry: () => void; mailto: string; what: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (error) ref.current?.focus() }, [error])
  if (!error) return null
  const why = error.reason === 'offline' ? 'We could not reach our message service. Check your internet connection.'
    : error.reason === 'timeout' ? 'Our message service took too long to answer.'
    : 'Our message service did not accept it.'
  return (
    <div ref={ref} tabIndex={-1} className="form-message error" role="alert" data-testid="form-send-failed">
      <p style={{ marginBottom: '0.6rem' }}>
        <strong>Your {what} was not sent.</strong> {why} Everything you typed is still in the form.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
        <button type="button" className="btn btn-primary btn-sm" onClick={onRetry}>Try again</button>
        <a className="btn btn-outline btn-sm" href={mailto}>Email it to {CONTACT.email} instead</a>
      </div>
    </div>
  )
}

/** Thank-you message, focused so screen-reader and keyboard users hear it straight away. */
export function SentMessage({ show, children }: { show: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (show) ref.current?.focus() }, [show])
  if (!show) return null
  return <div ref={ref} tabIndex={-1} className="form-message success" role="status" data-testid="form-sent">{children}</div>
}
