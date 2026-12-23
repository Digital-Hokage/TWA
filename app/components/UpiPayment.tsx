'use client'

import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import './upi.css'
import UpiQr, { qrPngDataUrl, type QrPresentation } from './UpiQr'
import { trackEvent } from '../lib/gtag'

export type DonationConfig = {
  enabled: boolean
  campaign_label: string
  presets: { amount_paise: number; label: string; upi_eligible: boolean }[]
  min_paise: number
  max_paise: number
  payee: { vpa: string; name: string }
  qr: QrPresentation
}

type Intent = {
  intent_id: string
  client_secret: string
  reference: string
  amount_paise: number
  amount_display: string
  payee: { vpa: string; name: string }
  campaign_label: string
  upi_uri: string
  status: string
  verification: string
  qr: QrPresentation
  created_at: string
}

type Platform = 'android' | 'ios' | 'mobile' | 'desktop'

const STORAGE_KEY = 'twa-upi-intent'

/** The UPI link must pay the configured recipient exactly the confirmed amount, in INR. */
export function upiLinkMatches(uri: string, vpa: string, paise: number): boolean {
  if (!uri.startsWith('upi://pay?')) return false
  const q = new URLSearchParams(uri.slice('upi://pay?'.length))
  const am = Math.floor(paise / 100) + '.' + String(paise % 100).padStart(2, '0')
  return q.get('pa') === vpa && q.get('am') === am && q.get('cu') === 'INR' && q.getAll('pa').length === 1 && q.getAll('am').length === 1
}

export const formatINR = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: paise % 100 ? 2 : 0 }).format(paise / 100)

function detectPlatform(): Platform {
  const ua = navigator.userAgent
  if (/Android/i.test(ua)) return 'android'
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios'
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData
  if (uaData?.mobile || /Mobi/i.test(ua)) return 'mobile'
  return 'desktop'
}

export function useDonationConfig() {
  const [config, setConfig] = useState<DonationConfig | null | 'unavailable'>(null)
  useEffect(() => {
    let live = true
    fetch('/api/v1/donations/config')
      // Always read the body (also on errors) so the connection is released.
      .then((r) => r.json().catch(() => null).then((j) => (r.ok ? j : null)))
      .then((j) => { if (live) setConfig(j?.data?.enabled ? (j.data as DonationConfig) : 'unavailable') })
      .catch(() => { if (live) setConfig('unavailable') })
    return () => { live = false }
  }, [])
  return config
}

export default function UpiPayment({
  amountPaise,
  monthly,
  config,
  onIntent,
}: {
  amountPaise: number
  monthly: boolean
  config: DonationConfig | null | 'unavailable'
  onIntent?: (intent: { reference: string; amount_paise: number } | null) => void
}) {
  const [platform, setPlatform] = useState<Platform>('desktop')
  const [intent, setIntent] = useState<Intent | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [appHint, setAppHint] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [utr, setUtr] = useState('')
  const [claim, setClaim] = useState<{ state: 'idle' | 'sending' | 'done' | 'error'; message?: string }>({ state: 'idle' })
  const panelRef = useRef<HTMLDivElement>(null)
  const appTimer = useRef<number | null>(null)
  const restored = useRef(false)

  useEffect(() => { setPlatform(detectPlatform()) }, [])

  // Restore a recent intent if the browser reloaded the page while the donor was in a UPI app,
  // but only one that still pays the recipient configured now.
  useEffect(() => {
    if (restored.current || config === null) return
    restored.current = true
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as (Intent & { saved_at: number }) | null
      if (!saved) return
      const fresh = Date.now() - saved.saved_at < 2 * 60 * 60 * 1000
      if (config !== 'unavailable' && fresh && saved.payee?.vpa === config.payee.vpa && upiLinkMatches(saved.upi_uri, config.payee.vpa, saved.amount_paise)) {
        setIntent(saved)
        onIntent?.({ reference: saved.reference, amount_paise: saved.amount_paise })
      } else {
        sessionStorage.removeItem(STORAGE_KEY)
      }
    } catch {
      /* storage unavailable */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config])

  // Any change of amount invalidates the confirmed QR: the donor must confirm again.
  useEffect(() => {
    if (intent && intent.amount_paise !== amountPaise) {
      setIntent(null)
      setAppHint(false)
      setClaim({ state: 'idle' })
      onIntent?.(null)
      try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amountPaise])

  useEffect(() => {
    const cancel = () => {
      if (appTimer.current) window.clearTimeout(appTimer.current)
      appTimer.current = null
    }
    const onHide = () => { if (document.visibilityState === 'hidden') cancel() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('blur', cancel)
      cancel()
    }
  }, [])

  if (config === null) {
    return <div className="upi-panel upi-panel--muted" aria-busy="true">Loading UPI payment options…</div>
  }
  if (config === 'unavailable') {
    return (
      <div className="upi-panel upi-panel--muted" role="status">
        <strong>UPI QR is unavailable right now.</strong> You can still give by bank transfer (details below) or submit a pledge.
      </div>
    )
  }

  const tooLow = amountPaise < config.min_paise
  const tooHigh = amountPaise > config.max_paise
  const mobile = platform !== 'desktop'
  const payeeVpa = config.payee.vpa

  async function confirm() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/v1/donations/intents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ amount_paise: amountPaise, source: 'custom' }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.ok) {
        setError(json?.error?.message ?? 'Could not prepare the UPI payment. Please try again.')
        return
      }
      const it = json.data as Intent
      // Defensive: the QR and the button must show exactly the amount the donor confirmed.
      if (it.amount_paise !== amountPaise || it.payee?.vpa !== payeeVpa || !upiLinkMatches(it.upi_uri, payeeVpa, amountPaise)) {
        setError('The payment details did not match your amount. Please try again.')
        return
      }
      setIntent(it)
      onIntent?.({ reference: it.reference, amount_paise: it.amount_paise })
      try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...it, saved_at: Date.now() })) } catch { /* ignore */ }
      trackEvent('upi_qr_shown', 'donation', platform, Math.round(amountPaise / 100))
      requestAnimationFrame(() => panelRef.current?.focus())
    } catch {
      setError('Could not reach the server. Check your connection, or use bank transfer below.')
    } finally {
      setBusy(false)
    }
  }

  function openApp() {
    setAppHint(false)
    trackEvent('upi_app_open', 'donation', platform, Math.round(amountPaise / 100))
    if (appTimer.current) window.clearTimeout(appTimer.current)
    // If the page is still in front after a moment, no UPI app picked up the link.
    appTimer.current = window.setTimeout(() => {
      if (document.visibilityState === 'visible') setAppHint(true)
    }, 2500)
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      window.setTimeout(() => setCopied(null), 1800)
    } catch {
      /* clipboard unavailable — text is visible and selectable */
    }
  }

  async function saveQr() {
    if (!intent) return
    const url = await qrPngDataUrl(intent.upi_uri, intent.qr)
    const a = document.createElement('a')
    a.href = url
    a.download = `TWA-UPI-${intent.amount_paise / 100}-${intent.reference}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  async function submitClaim() {
    if (!intent) return
    if (!/^\d{12}$/.test(utr)) {
      setClaim({ state: 'error', message: 'Enter the 12-digit UPI reference (UTR) from your UPI app.' })
      return
    }
    setClaim({ state: 'sending' })
    try {
      const res = await fetch(`/api/v1/donations/intents/${intent.intent_id}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Secret': intent.client_secret },
        body: JSON.stringify({ utr }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.ok) {
        setClaim({ state: 'error', message: json?.error?.message ?? 'Could not save your reference. Please email it to us instead.' })
        return
      }
      setClaim({ state: 'done' })
      trackEvent('upi_claim_submitted', 'donation', platform, Math.round(amountPaise / 100))
    } catch {
      setClaim({ state: 'error', message: 'Could not reach the server. Please email your UTR to us instead.' })
    }
  }

  function reset() {
    setIntent(null)
    setAppHint(false)
    setClaim({ state: 'idle' })
    setUtr('')
    onIntent?.(null)
    try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
  }

  /* ── Step 1: confirm the amount ─────────────────────────── */
  if (!intent) {
    return (
      <div className="upi-panel">
        <div className="upi-head">
          <span className="upi-badge">UPI</span>
          <div>
            <p className="upi-title">Pay now with any UPI app</p>
            <p className="upi-sub">Google Pay, PhonePe, Paytm, BHIM or your bank&apos;s app. No card or login needed.</p>
          </div>
        </div>
        {tooLow && <p className="upi-note" role="status">The minimum UPI gift is {formatINR(config.min_paise)}.</p>}
        {tooHigh && (
          <p className="upi-note" role="status">
            UPI payments are limited to {formatINR(config.max_paise)} each. For larger gifts please use bank transfer below.
          </p>
        )}
        {error && <p className="form-message error" role="alert">{error}</p>}
        <button
          type="button"
          className="btn btn-accent btn-block btn-lg"
          disabled={tooLow || tooHigh || busy}
          onClick={confirm}
          data-testid="upi-confirm"
        >
          {busy ? 'Preparing…' : <>Confirm {formatINR(amountPaise)} and {mobile ? 'pay by UPI' : 'show UPI QR'}</>}
        </button>
        {monthly && <p className="upi-hint">UPI payments are one-time. For monthly giving, pay each month or pledge below and we&apos;ll remind you.</p>}
      </div>
    )
  }

  /* ── Step 2: pay ─────────────────────────────────────────── */
  const qrLabel = `UPI QR code to pay ${intent.amount_display} to ${intent.payee.name}`
  const qrBlock = (
    <figure className={`upi-qr ${intent.qr.frame === 'card' ? 'upi-qr--card' : ''}`}>
      <UpiQr uri={intent.upi_uri} presentation={intent.qr} label={qrLabel} />
      <figcaption>
        <span className="upi-qr-amount">{intent.amount_display}</span>
        <span>{intent.qr.caption}</span>
      </figcaption>
    </figure>
  )

  return (
    <div className="upi-panel upi-panel--active" ref={panelRef} tabIndex={-1} aria-labelledby="upi-pay-title" data-platform={platform}>
      <div className="upi-head">
        <span className="upi-badge">UPI</span>
        <div>
          <p className="upi-title" id="upi-pay-title">Pay {intent.amount_display} to {intent.payee.name}</p>
          <p className="upi-sub">
            {intent.campaign_label && <>{intent.campaign_label} · </>}
            Reference <span className="upi-mono">{intent.reference}</span>
          </p>
        </div>
      </div>

      {mobile && (
        <div className="upi-mobile">
          <a
            href={intent.upi_uri}
            className="btn btn-accent btn-block btn-lg upi-app-btn"
            onClick={openApp}
            data-testid="upi-app-button"
          >
            Pay {intent.amount_display} with a UPI app
          </a>
          {platform === 'ios' && (
            <p className="upi-hint">
              On iPhone, if no app opens, tap <strong>Save QR</strong> below and choose “scan from photo” in your UPI app, or copy the UPI ID.
            </p>
          )}
          {appHint && (
            <div className="upi-note" role="status">
              <strong>No UPI app opened?</strong> Scan the QR below from another phone, save the QR and open it from
              your UPI app&apos;s scanner, copy the UPI ID, or use bank transfer or the pledge form below.
            </div>
          )}
        </div>
      )}

      <div className={`upi-body ${mobile ? 'upi-body--mobile' : ''}`}>
        {mobile ? (
          <details className="upi-qr-details">
            <summary>Show QR code to scan from another phone</summary>
            {qrBlock}
          </details>
        ) : (
          qrBlock
        )}
        <div className="upi-details">
          {!mobile && (
            <ol className="upi-steps">
              <li>Open any UPI app on your phone and tap <strong>Scan</strong>.</li>
              <li>Check the name and amount: <strong>{intent.payee.name}</strong>, <strong>{intent.amount_display}</strong>.</li>
              <li>Approve with your UPI PIN.</li>
            </ol>
          )}
          {intent.qr.show_vpa && (
            <div className="upi-row">
              <div>
                <span className="upi-label">UPI ID</span>
                <span className="upi-mono" data-testid="upi-vpa">{intent.payee.vpa}</span>
              </div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => copy(intent.payee.vpa, 'vpa')} aria-label="Copy UPI ID">
                {copied === 'vpa' ? <><Icon name="check" size={14} /> Copied</> : 'Copy'}
              </button>
            </div>
          )}
          <div className="upi-row">
            <div>
              <span className="upi-label">Amount</span>
              <span className="upi-mono">{intent.amount_display}</span>
            </div>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => copy(String(intent.amount_paise / 100), 'amount')} aria-label="Copy amount">
              {copied === 'amount' ? <><Icon name="check" size={14} /> Copied</> : 'Copy'}
            </button>
          </div>
          <div className="upi-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={saveQr}>Save QR</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>Change amount</button>
          </div>
        </div>
      </div>

      <div className="upi-claim">
        {claim.state === 'done' ? (
          <p className="form-message success" role="status">
            Thank you. We&apos;ve noted UTR ending {utr.slice(-4)} against reference {intent.reference}. Your gift is confirmed
            once it appears in TWA&apos;s bank statement; add your details in the pledge form below for your 80G receipt.
          </p>
        ) : (
          <>
            <label htmlFor="upi-utr" className="upi-claim-label">
              Paid? Add the 12-digit UPI reference (UTR) so we can match your gift
            </label>
            <div className="upi-claim-row">
              <input
                id="upi-utr"
                className="input"
                inputMode="numeric"
                autoComplete="off"
                maxLength={12}
                placeholder="e.g. 412345678901"
                value={utr}
                onChange={(e) => setUtr(e.target.value.replace(/\D/g, '').slice(0, 12))}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitClaim() } }}
                aria-invalid={claim.state === 'error' || undefined}
                aria-describedby="upi-utr-help"
              />
              <button type="button" className="btn btn-primary" onClick={submitClaim} disabled={claim.state === 'sending'}>
                {claim.state === 'sending' ? 'Saving…' : 'Submit'}
              </button>
            </div>
            <p id="upi-utr-help" className="upi-hint">
              {claim.state === 'error' ? <span className="field-error">{claim.message}</span> : 'Optional. TWA confirms every UPI gift against the bank statement before issuing a receipt.'}
            </p>
          </>
        )}
      </div>

    </div>
  )
}
