import type { Metadata } from 'next'
import { ORG } from './constants'

const DEFAULT_IMAGE = { url: '/og-image.jpg', width: 1200, height: 630, alt: `${ORG.name}, ${ORG.city}` }

/**
 * Per-page metadata: its own canonical URL (with the trailing slash the static host serves),
 * Open Graph and Twitter card, so shared links preview the page rather than the homepage.
 */
export function pageMetadata({ title, description, path }: { title?: string; description: string; path: string }): Metadata {
  const url = path === '/' ? '/' : `${path.replace(/\/+$/, '')}/`
  const shareTitle = title ? `${title} · ${ORG.shortName}` : `${ORG.name} — ${ORG.city}`
  return {
    ...(title ? { title } : {}),
    description,
    alternates: { canonical: url },
    openGraph: { type: 'website', locale: 'en_IN', siteName: ORG.shortName, url, title: shareTitle, description, images: [DEFAULT_IMAGE] },
    twitter: { card: 'summary_large_image', title: shareTitle, description, images: [DEFAULT_IMAGE.url] },
  }
}
