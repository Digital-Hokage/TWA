/**
 * Blog Admin API client: the same versioned connector API agents and portals use, with the
 * signed-in staff session (or a connector token) as the bearer. Errors keep the contract's
 * stable code, the HTTP status and any field paths so the editor can show them in place.
 */
export type FieldIssue = { path: string; message: string }

export class DeskError extends Error {
  status: number
  code: string
  fields: FieldIssue[]
  warnings: FieldIssue[]
  details: Record<string, unknown>
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
    this.fields = Array.isArray(details.fields) ? (details.fields as FieldIssue[]) : []
    this.warnings = Array.isArray(details.warnings) ? (details.warnings as FieldIssue[]) : []
  }
}

export type ApiInit = Omit<RequestInit, 'body'> & { json?: unknown; body?: BodyInit; contentType?: string }
export type Api = <T = any>(path: string, init?: ApiInit) => Promise<T & { __warnings?: FieldIssue[] }>

/** @param onExpired called once when the session or token is no longer accepted (401) */
export function makeApi(base: string, token: () => string, onExpired: () => void): Api {
  return async (path, init = {}) => {
    const { json, contentType, headers, ...rest } = init
    const h: Record<string, string> = { Accept: 'application/json', ...((headers as Record<string, string>) ?? {}) }
    const t = token()
    if (t) h.Authorization = `Bearer ${t}`
    let body = init.body
    if (json !== undefined) {
      body = JSON.stringify(json)
      h['Content-Type'] = 'application/json'
    } else if (contentType) h['Content-Type'] = contentType
    let res: Response
    try {
      res = await fetch(`${base}${path}`, { ...rest, headers: h, body, cache: 'no-store', credentials: 'omit' })
    } catch {
      throw new DeskError(0, 'network_error', 'Could not reach the server. Check your connection and try again (retrying is safe).')
    }
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.ok) {
      const e = data?.error ?? {}
      const err = new DeskError(res.status, String(e.code ?? 'http_error'), String(e.message ?? `Request failed (${res.status}).`), e)
      if (res.status === 401 && t) onExpired()
      throw err
    }
    const out = data.data ?? {}
    if (Array.isArray(data.warnings) && data.warnings.length && typeof out === 'object') Object.defineProperty(out, '__warnings', { value: data.warnings, enumerable: false })
    return out
  }
}

/** One line for an error, with field messages appended. */
export function describe(e: unknown): string {
  if (e instanceof DeskError) {
    const f = e.fields.length ? ` ${e.fields.slice(0, 6).map((x) => `${x.path.replace(/^\$\.?/, '') || 'body'}: ${x.message}`).join(' · ')}${e.fields.length > 6 ? ` (+${e.fields.length - 6} more)` : ''}` : ''
    return `${e.message}${f}`
  }
  return (e as Error)?.message ?? String(e)
}
