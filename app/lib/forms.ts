import { submitForm } from './web3forms'
import { CONTACT } from './constants'

/** A send that did not reach the inbox, with a reason a visitor can act on. */
export class SendError extends Error {
  constructor(public reason: 'offline' | 'timeout' | 'rejected', message: string) {
    super(message)
  }
}

export type FieldProblem = { id: string; label: string; message: string }

/**
 * The browser's own constraint checks (required, type, pattern, length), collected so the form
 * can show one summary with links instead of a single native bubble. Marks invalid fields with
 * aria-invalid and clears it on fields that are now valid.
 */
export function invalidFields(form: HTMLFormElement): FieldProblem[] {
  const problems: FieldProblem[] = []
  for (const el of Array.from(form.elements)) {
    const field = el as HTMLInputElement
    if (!field.id || !('validity' in field) || field.type === 'hidden' || field.closest('[data-honeypot]')) continue
    if (field.validity.valid) {
      field.removeAttribute('aria-invalid')
      continue
    }
    field.setAttribute('aria-invalid', 'true')
    const label = form.querySelector(`label[for="${field.id}"]`)?.textContent?.replace(/\s+/g, ' ').trim() || field.name
    let message = field.validationMessage
    if (field.validity.valueMissing) message = 'This is required.'
    else if (field.validity.typeMismatch && field.type === 'email') message = 'Enter an email address like name@example.com.'
    else if (field.validity.tooShort) message = `Enter at least ${field.minLength} characters.`
    else if (field.validity.patternMismatch && field.title) message = field.title
    problems.push({ id: field.id, label, message })
  }
  return problems
}

/**
 * Deliver a form to the TWA inbox (Web3Forms). A filled honeypot means a bot: nothing is sent and
 * the caller shows the normal thank-you. Times out after 15 s so the visitor is never left waiting.
 */
export async function deliver(payload: Record<string, unknown>, honeypot: string): Promise<void> {
  if (honeypot) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new SendError('offline', 'You appear to be offline.')
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 15000)
  try {
    const res = await submitForm({ ...payload, botcheck: false }, ctrl.signal)
    if (!res.success) throw new SendError('rejected', res.message || 'The message service did not accept it.')
  } catch (e) {
    if (e instanceof SendError) throw e
    if ((e as Error)?.name === 'AbortError') throw new SendError('timeout', 'The message service took too long to answer.')
    throw new SendError('offline', 'We could not reach the message service.')
  } finally {
    clearTimeout(timer)
  }
}

/** A mailto: link carrying what the visitor typed, so a failed send is never lost work. */
export function mailtoFallback(subject: string, fields: Record<string, string | undefined>): string {
  const body = Object.entries(fields)
    .filter(([, v]) => v && v.trim())
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
  return `mailto:${CONTACT.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
