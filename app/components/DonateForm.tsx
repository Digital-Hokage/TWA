'use client'

import { useMemo, useRef, useState } from 'react'
import { DONATION_PRESETS } from '../lib/constants'
import Icon from './Icon'
import UpiPayment, { useDonationConfig } from './UpiPayment'
import { trackEvent } from '../lib/gtag'
import { deliver, invalidFields, mailtoFallback, SendError, type FieldProblem } from '../lib/forms'
import { ErrorSummary, Honeypot, SendFailed, SentMessage } from './FormFeedback'
import { CONTACT } from '../lib/constants'

type Frequency = 'one-time' | 'monthly'

const formatINR = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n)

// On static hosting there is no server to create or verify Razorpay orders, so the
// old /api/donations/create-order + /api/donations/verify flow cannot run here.
// Instead, set NEXT_PUBLIC_RAZORPAY_PAYMENT_URL to a hosted Razorpay Payment Page /
// Payment Button link (create one in the Razorpay Dashboard → Payment Pages). That
// opens Razorpay's own secure, hosted checkout — no backend required on our side.
// Leave it blank to show the pledge-only flow.
const RAZORPAY_PAYMENT_URL = process.env.NEXT_PUBLIC_RAZORPAY_PAYMENT_URL ?? ''
const PAY_NOW_ENABLED = /^https?:\/\//.test(RAZORPAY_PAYMENT_URL)

export default function DonateForm() {
  const [frequency, setFrequency] = useState<Frequency>('monthly')
  const [amount, setAmount] = useState<number>(8500)
  const [donor, setDonor] = useState({ name: '', email: '', phone: '', pan: '', message: '' })
  const [submitted, setSubmitted] = useState(false)
  const [sending, setSending] = useState(false)
  const [problems, setProblems] = useState<FieldProblem[]>([])
  const [failure, setFailure] = useState<SendError | null>(null)
  const [trap, setTrap] = useState('')
  const formRef = useRef<HTMLFormElement>(null)
  const [customText, setCustomText] = useState('8500')
  const [upiRef, setUpiRef] = useState<{ reference: string; amount_paise: number } | null>(null)
  const donationConfig = useDonationConfig()

  // Presets come from TWA's protected donation settings when the API is reachable,
  // otherwise from the built-in defaults. Amounts are whole rupees in the UI and
  // are sent to the server as integer paise.
  const presets = useMemo(
    () =>
      donationConfig && donationConfig !== 'unavailable' && donationConfig.presets.length > 0
        ? donationConfig.presets.map((p) => ({ amount: p.amount_paise / 100, label: p.label }))
        : DONATION_PRESETS.map((p) => ({ amount: p.amount, label: p.label })),
    [donationConfig],
  )
  const amountPaise = Math.round(amount * 100)
  const chooseAmount = (rupees: number) => {
    setAmount(rupees)
    setCustomText(String(rupees))
  }

  const impact = useMemo(() => {
    if (amount >= 102000) return 'Funds one patient for a full year.'
    if (amount >= 25500)  return 'Funds three patients for one month.'
    if (amount >= 8500)   return 'Funds one patient for one month.'
    if (amount >= 2500)   return 'Provides one month of medicines for one patient.'
    if (amount > 0)       return 'Every contribution adds up — thank you.'
    return ''
  }, [amount])

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (sending) return
    setSubmitted(false)
    setFailure(null)
    const found = invalidFields(e.currentTarget)
    setProblems(found)
    if (found.length) return
    setSending(true)
    trackEvent('donation_initiated', 'engagement', undefined, amount)

    const freqLabel = frequency === 'monthly' ? 'Monthly recurring' : 'One-time'
    try {
      // Delivered to the NGO inbox via Web3Forms (no backend needed on static hosting).
      await deliver({
        subject: 'New Donation Pledge — TWA Chennai',
        name: donor.name,
        email: donor.email,
        phone: donor.phone,
        amount: `₹${amount.toLocaleString('en-IN')}`,
        frequency: freqLabel,
        pan: donor.pan,
        message: donor.message,
        ...(upiRef ? { upi_reference: upiRef.reference, upi_amount: `₹${(upiRef.amount_paise / 100).toLocaleString('en-IN')}` } : {}),
      }, trap)
      setSubmitted(true)
    } catch (err) {
      setFailure(err instanceof SendError ? err : new SendError('offline', String(err)))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="card" style={{ maxWidth: 640, margin: '0 auto' }}>
      <h2 id="donate-form-heading" style={{ marginBottom: '0.25rem' }}>Make a donation</h2>
      <p className="text-muted" style={{ fontSize: '0.95rem', marginBottom: '1.5rem' }}>
        Choose an amount, then pay instantly with any UPI app
        {PAY_NOW_ENABLED ? ', pay online through Razorpay,' : ''} or submit a pledge and our team will follow up
        with payment instructions and an 80G receipt.
      </p>

      {/* Frequency */}
      <div role="group" aria-label="Donation frequency"
        style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '1.25rem' }}>
        {(['monthly', 'one-time'] as Frequency[]).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFrequency(f)}
            aria-pressed={frequency === f}
            className={frequency === f ? 'btn btn-primary' : 'btn btn-outline'}
            style={{ width: '100%' }}
          >
            {f === 'monthly' ? 'Monthly' : 'One-time'}
          </button>
        ))}
      </div>

      {/* Presets */}
      <fieldset style={{ border: 0, padding: 0, marginBottom: '1.25rem' }}>
        <legend className="sr-only">Suggested amount</legend>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
          {presets.map((p) => (
            <button
              key={p.amount}
              type="button"
              onClick={() => chooseAmount(p.amount)}
              aria-pressed={amount === p.amount}
              className={amount === p.amount ? 'card' : 'card card-flat'}
              style={{
                textAlign: 'left', padding: '0.9rem 1rem', cursor: 'pointer',
                borderColor: amount === p.amount ? 'var(--color-primary)' : 'var(--color-border)',
                borderLeft: `3px solid ${amount === p.amount ? 'var(--color-primary)' : 'transparent'}`,
                background: amount === p.amount
                  ? 'linear-gradient(135deg, rgba(76,122,76,0.07) 0%, rgba(76,122,76,0.03) 100%)'
                  : '#fff',
                boxShadow: amount === p.amount ? 'var(--shadow-sm)' : 'none',
                transition: 'border-color .15s ease, background .15s ease, box-shadow .15s ease',
              }}
            >
              <div style={{ fontWeight: 700, fontSize: '1rem', color: amount === p.amount ? 'var(--color-primary)' : 'var(--color-text)' }}>{formatINR(p.amount)}</div>
              <div style={{ fontSize: '0.82rem', color: amount === p.amount ? 'var(--color-primary-dark)' : 'var(--color-text-subtle)' }}>{p.label}</div>
            </button>
          ))}
        </div>
      </fieldset>

      {/* Custom amount */}
      <div className="field">
        <label htmlFor="amount">Or enter an amount (INR)</label>
        <input
          id="amount" name="amount" type="text" inputMode="numeric" autoComplete="off"
          value={customText}
          onChange={(e) => {
            // Whole rupees only; commas and spaces are ignored. Validated again on the server in paise.
            const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 9)
            setCustomText(digits)
            setAmount(digits ? Number(digits) : 0)
          }}
          className="input" aria-describedby="amount-hint"
        />
        <span className="hint" id="amount-hint">{amount > 0 ? `${formatINR(amount)}. ` : ''}{impact}</span>
      </div>

      {/* UPI — QR + mobile app button for the confirmed amount */}
      <UpiPayment amountPaise={amountPaise} monthly={frequency === 'monthly'} config={donationConfig} onIntent={setUpiRef} />

      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', margin: '0.5rem 0 1.1rem' }}>
        <hr style={{ flex: 1, border: 0, borderTop: '1px solid var(--color-border)' }} />
        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-subtle)', fontWeight: 600 }}>
          {upiRef ? 'add your details for the 80G receipt' : 'or pledge and we’ll follow up'}
        </span>
        <hr style={{ flex: 1, border: 0, borderTop: '1px solid var(--color-border)' }} />
      </div>

      <form ref={formRef} onSubmit={onSubmit} aria-labelledby="donate-form-heading" noValidate style={{ position: 'relative' }}>
      <SentMessage show={submitted}>
        Thank you — your pledge has been received. Our team will email you a secure payment link
        and your 80G receipt details. Questions? Email{' '}
        <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>.
      </SentMessage>
      <ErrorSummary problems={problems} />
      <SendFailed error={failure} what="pledge" onRetry={() => formRef.current?.requestSubmit()}
        mailto={mailtoFallback('Donation pledge', { Name: donor.name, Email: donor.email, Phone: donor.phone, Amount: `₹${amount.toLocaleString('en-IN')}`, Frequency: frequency === 'monthly' ? 'Monthly' : 'One-time', PAN: donor.pan, 'UPI reference': upiRef?.reference, Message: donor.message })} />
      <Honeypot value={trap} onChange={setTrap} />

      {/* Donor details */}
      <div className="grid grid-2" style={{ gap: '0.75rem' }}>
        <div className="field">
          <label htmlFor="name">Full name *</label>
          <input id="name" name="name" type="text" required minLength={2} maxLength={80}
            value={donor.name} onChange={(e) => setDonor({ ...donor, name: e.target.value })}
            autoComplete="name" className="input" />
        </div>
        <div className="field">
          <label htmlFor="email">Email *</label>
          <input id="email" name="email" type="email" required
            value={donor.email} onChange={(e) => setDonor({ ...donor, email: e.target.value })}
            autoComplete="email" className="input" />
        </div>
        <div className="field">
          <label htmlFor="phone">Phone *</label>
          <input id="phone" name="phone" type="tel" inputMode="tel" required maxLength={20}
            pattern="\+?[0-9](?:[ \-]?[0-9]){9,14}" title="Enter a full phone number of at least 10 digits (for example 98400 12345). Add + and the country code if it is outside India."
            value={donor.phone} onChange={(e) => setDonor({ ...donor, phone: e.target.value })}
            autoComplete="tel" className="input" />
        </div>
        <div className="field">
          <label htmlFor="pan">PAN <span className="text-subtle" style={{ fontWeight: 400 }}>(for 80G receipt)</span></label>
          <input id="pan" name="pan" type="text" maxLength={10}
            value={donor.pan} onChange={(e) => setDonor({ ...donor, pan: e.target.value.toUpperCase() })}
            pattern="^[A-Z]{5}[0-9]{4}[A-Z]$" title="A PAN is 10 characters: 5 letters, 4 digits, 1 letter (for example ABCDE1234F)."
            placeholder="ABCDE1234F" className="input" />
        </div>
      </div>

      <div className="field">
        <label htmlFor="message">Message (optional)</label>
        <textarea id="message" name="message" maxLength={500}
          value={donor.message} onChange={(e) => setDonor({ ...donor, message: e.target.value })}
          className="textarea" placeholder="Dedicate this gift, ask a question, or leave a note." />
      </div>

      {/* Option A — Pay Now via Razorpay's hosted Payment Page (only when configured) */}
      {PAY_NOW_ENABLED && (
        <>
          <a
            href={RAZORPAY_PAYMENT_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('donation_pay_now', 'engagement', undefined, amount)}
            className="btn btn-accent btn-block btn-lg"
          >
            Pay online securely via Razorpay
          </a>
          <p style={{ fontSize: '0.78rem', color: 'var(--color-text-subtle)', marginTop: '0.5rem', textAlign: 'center' }}>
            Opens Razorpay&apos;s secure hosted payment page in a new tab. You can enter your amount there.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', margin: '1.1rem 0' }}>
            <hr style={{ flex: 1, border: 0, borderTop: '1px solid var(--color-border)' }} />
            <span style={{ fontSize: '0.8rem', color: 'var(--color-text-subtle)', fontWeight: 600 }}>or prefer to pledge</span>
            <hr style={{ flex: 1, border: 0, borderTop: '1px solid var(--color-border)' }} />
          </div>
        </>
      )}

      {/* Option B — Pledge (delivered by email via Web3Forms) */}
      <button type="submit" disabled={amount < 100 || sending} className="btn btn-primary btn-block btn-lg">
        {sending
          ? 'Submitting…'
          : <>Pledge {formatINR(amount)}{frequency === 'monthly' ? ' / month' : ''} <Icon name="arrow-right" size={16} /></>}
      </button>

      <p style={{ fontSize: '0.8rem', color: 'var(--color-text-subtle)', marginTop: '0.8rem', textAlign: 'center' }}>
        Submitting your pledge sends your details securely to our team, who will follow up with a
        secure payment link and 80G receipt. By donating you agree to our{' '}
        <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.
      </p>
      </form>
    </div>
  )
}
