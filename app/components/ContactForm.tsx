'use client'

import { useRef, useState } from 'react'
import Icon from './Icon'
import { trackEvent } from '../lib/gtag'
import { deliver, invalidFields, mailtoFallback, SendError, type FieldProblem } from '../lib/forms'
import { CONTACT } from '../lib/constants'
import { ErrorSummary, Honeypot, SendFailed, SentMessage } from './FormFeedback'

const EMPTY = { name: '', email: '', phone: '', subject: '', message: '' }

export default function ContactForm() {
  const [data, setData] = useState(EMPTY)
  const [submitted, setSubmitted] = useState(false)
  const [sending, setSending] = useState(false)
  const [problems, setProblems] = useState<FieldProblem[]>([])
  const [failure, setFailure] = useState<SendError | null>(null)
  const [trap, setTrap] = useState('')
  const formRef = useRef<HTMLFormElement>(null)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (sending) return
    setSubmitted(false)
    setFailure(null)
    const found = invalidFields(e.currentTarget)
    setProblems(found)
    if (found.length) return
    setSending(true)
    trackEvent('contact_form', 'engagement')
    try {
      // Delivered to the NGO inbox via Web3Forms (no backend needed on static hosting).
      await deliver({
        subject: 'Contact Message — TWA Chennai',
        name: data.name,
        email: data.email,
        phone: data.phone,
        subject_line: data.subject,
        message: data.message,
      }, trap)
      setSubmitted(true)
      setData(EMPTY)
    } catch (err) {
      setFailure(err instanceof SendError ? err : new SendError('offline', String(err)))
    } finally {
      setSending(false)
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="card" noValidate style={{ position: 'relative' }}>
      <h2 style={{ marginBottom: '0.25rem' }}>Send us a message</h2>
      <p className="text-muted" style={{ fontSize: '0.95rem', marginBottom: '1.25rem' }}>
        For donations, volunteering or media queries. Fields marked * are required.
      </p>

      <SentMessage show={submitted}>
        Thank you — your message has been sent. We&apos;ll get back to you soon. You can also
        reach us any time at <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>.
      </SentMessage>
      <ErrorSummary problems={problems} />
      <SendFailed error={failure} what="message" onRetry={() => formRef.current?.requestSubmit()}
        mailto={mailtoFallback(data.subject || 'Message from the website', { Name: data.name, Email: data.email, Phone: data.phone, Message: data.message })} />

      <Honeypot value={trap} onChange={setTrap} />
      <div className="grid grid-2" style={{ gap: '0.75rem' }}>
        <div className="field">
          <label htmlFor="c-name">Name *</label>
          <input id="c-name" required minLength={2} maxLength={80} className="input"
            value={data.name} onChange={(e) => setData({ ...data, name: e.target.value })} autoComplete="name" />
        </div>
        <div className="field">
          <label htmlFor="c-email">Email *</label>
          <input id="c-email" type="email" required maxLength={120} className="input"
            value={data.email} onChange={(e) => setData({ ...data, email: e.target.value })} autoComplete="email" />
        </div>
        <div className="field">
          <label htmlFor="c-phone">Phone (optional)</label>
          <input id="c-phone" type="tel" maxLength={20} className="input" inputMode="tel"
            pattern="\+?[0-9][0-9 \-]{6,18}" title="Use digits, spaces or hyphens, with an optional + at the start (for example 98400 12345)."
            value={data.phone} onChange={(e) => setData({ ...data, phone: e.target.value })} autoComplete="tel" />
        </div>
        <div className="field">
          <label htmlFor="c-subject">Subject *</label>
          <input id="c-subject" required maxLength={120} className="input"
            value={data.subject} onChange={(e) => setData({ ...data, subject: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="c-msg">Message *</label>
        <textarea id="c-msg" required minLength={10} maxLength={2000} className="textarea" aria-describedby="c-msg-hint"
          value={data.message} onChange={(e) => setData({ ...data, message: e.target.value })} />
        <span className="hint" id="c-msg-hint">{data.message.length}/2000 · at least 10 characters</span>
      </div>
      <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={sending}>
        {sending ? 'Sending…' : <>Send message <Icon name="arrow-right" size={16} /></>}
      </button>
      <p style={{ fontSize: '0.78rem', color: 'var(--color-text-subtle)', marginTop: '0.6rem', textAlign: 'center' }}>
        Your message is sent securely to {CONTACT.email}. We never share your details.
      </p>
    </form>
  )
}
