import type { JournalPageData, JournalPost } from './types'
import type { ResolvedSite } from './site'

/**
 * Article pages are served by the site's server (PHP core: JournalKit\Pages), which places the
 * article as inert JSON in <script id="{data_element_id}" type="application/json">. If that is
 * missing (for example after a client-side navigation), fall back to the public read API.
 */
export function readInjectedData(site: ResolvedSite): JournalPageData | null {
  if (typeof document === 'undefined') return null
  const el = document.getElementById(site.dataElementId)
  if (!el?.textContent) return null
  try {
    return JSON.parse(el.textContent) as JournalPageData
  } catch {
    return null
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export async function loadArticleData(site: ResolvedSite): Promise<JournalPageData | 'not_found' | 'error'> {
  const injected = readInjectedData(site)
  if (injected) return injected
  const path = window.location.pathname
  const base = escapeRe(site.journalPath)
  try {
    if (new RegExp(`^${base}/preview/?$`).test(path)) {
      const token = new URLSearchParams(window.location.search).get('token') ?? ''
      const res = await fetch(`${site.apiPath}/public/preview?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
      if (!res.ok) return { view: 'preview_invalid' }
      return { view: 'article', post: (await res.json()).data.post as JournalPost }
    }
    const m = path.match(new RegExp(`^${base}/([a-z0-9]+(?:-[a-z0-9]+)*)/?$`))
    if (!m) return 'not_found'
    const res = await fetch(`${site.apiPath}/public/posts/${m[1]}`)
    if (res.status === 410) return { view: 'gone' }
    if (res.status === 404) return 'not_found'
    if (!res.ok) return 'error'
    return { view: 'article', post: (await res.json()).data.post as JournalPost }
  } catch {
    return 'error'
  }
}

export async function loadPublishedPosts(site: ResolvedSite): Promise<JournalPost[] | 'error'> {
  try {
    const res = await fetch(`${site.apiPath}/public/posts`)
    if (!res.ok) return 'error'
    const json = await res.json()
    return (json?.data?.posts ?? []) as JournalPost[]
  } catch {
    return 'error'
  }
}
