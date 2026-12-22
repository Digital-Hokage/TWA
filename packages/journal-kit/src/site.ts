/**
 * Site configuration (contract/site.schema.json) and the helpers components derive from it.
 * The same JSON file configures the PHP core, so branding, topics and paths are defined once per site.
 */
import { contract, type HeroStyle, type Layout, type Palette } from './contract'
import type { IconName } from './icons'

export interface SiteTopic { id: string; label: string; sensitive?: boolean }
export interface SiteLink { label: string; href: string; style?: 'primary' | 'outline'; icon?: IconName }
export interface SiteCta { title: string; text?: string; label: string; href: string; icon?: IconName }

export type CopyKey =
  | 'landing_eyebrow' | 'landing_title' | 'landing_text' | 'landing_empty_title' | 'landing_empty_text'
  | 'landing_error_title' | 'landing_error_text' | 'filter_label' | 'filter_all' | 'filter_empty' | 'featured_badge'
  | 'back_to_journal' | 'browse_journal' | 'contents_title' | 'reviewed_by' | 'sensitive_reviewed_by'
  | 'sensitive_reviewed_badge' | 'sensitive_disclaimer_text' | 'ai_note_reviewed' | 'ai_note_unreviewed'
  | 'ai_note_published' | 'gone_text' | 'preview_expired_text' | 'not_found_text' | 'error_text' | 'desk_text'
  | 'reviewer_credentials_placeholder' | 'unavailable_text'

/** The committed, non-secret site configuration (site.json). */
export interface SiteConfig {
  $schema?: string
  kit: string
  site_id: string
  name: string
  journal_name: string
  origin: string
  internal_hosts?: string[]
  paths: { journal: string; desk?: string; api: string; schema?: string; trailing_slash?: boolean }
  data_element_id?: string
  storage_prefix?: string
  token_header?: string
  locale: string
  time_zone: string
  languages: { code: string; label?: string; og_locale?: string }[]
  topics: SiteTopic[]
  layouts?: Partial<Record<Layout, { label: string }>>
  review?: { default_policy?: 'all_agent' | 'agent_health'; sensitive?: { badge?: string; ask?: string; help?: string } }
  media: { site_paths: string[]; approved_hosts?: string[] }
  seo: { site_name?: string; title_suffix: string; default_image?: string; default_image_alt?: string; publisher?: { type?: string; name: string; logo?: string } }
  copy?: Partial<Record<CopyKey, string>>
  landing_cta?: SiteCta
  article_links?: SiteLink[]
  icons?: Partial<Record<'sensitive_disclaimer' | 'story_card' | 'guide_card' | 'event_card', IconName>>
}

/** Neutral English defaults; every key can be overridden in site.json → copy. */
export const DEFAULT_COPY: Record<CopyKey, string> = {
  landing_eyebrow: '{journal}',
  landing_title: 'Stories, guides and updates.',
  landing_text: '',
  landing_empty_title: 'The first stories are on their way.',
  landing_empty_text: 'Check back soon.',
  landing_error_title: 'We couldn’t load the journal right now.',
  landing_error_text: 'Please try again in a moment.',
  filter_label: 'Filter stories by topic',
  filter_all: 'All stories',
  filter_empty: 'No stories in this topic yet.',
  featured_badge: 'Featured',
  back_to_journal: '← All stories',
  browse_journal: 'Browse the journal',
  contents_title: 'In this guide',
  reviewed_by: 'Reviewed by',
  sensitive_reviewed_by: 'Reviewed by',
  sensitive_reviewed_badge: 'Reviewed',
  sensitive_disclaimer_text: 'This article is for general information. It does not replace professional advice.',
  ai_note_reviewed: 'Drafted with AI assistance and reviewed by {reviewer} before publication.',
  ai_note_unreviewed: 'Drafted with AI assistance. Not yet reviewed by an editor.',
  ai_note_published: 'Drafted with AI assistance and reviewed by editors before publication.',
  gone_text: 'It has been withdrawn by the editors.',
  preview_expired_text: 'Preview links are private and short-lived. Ask an editor for a new link.',
  not_found_text: 'The link may be mistyped, or the article may have moved.',
  error_text: 'Please check your connection and try again in a moment.',
  desk_text: 'Preview, review and publish articles. Use your personal editor or publisher token.',
  reviewer_credentials_placeholder: 'e.g. Subject-matter expert',
  unavailable_text: 'The journal is temporarily unavailable. Please try again shortly.',
}

export interface ResolvedSite {
  config: SiteConfig
  journalPath: string
  apiPath: string
  dataElementId: string
  storagePrefix: string
  copy: (key: CopyKey, vars?: Record<string, string>) => string
  topicLabel: (id: string) => string
  layoutLabel: (layout: Layout) => string
  articlePath: (slug: string) => string
  isExternal: (href: string) => boolean
  formatDate: (iso?: string | null, opts?: Intl.DateTimeFormatOptions) => string
  formatDateTime: (iso: string) => string
}

const trim = (p: string) => p.replace(/\/+$/, '')

export function resolveSite(config: SiteConfig): ResolvedSite {
  const journalPath = trim(config.paths.journal)
  const hosts = new Set([new URL(config.origin).hostname, ...(config.internal_hosts ?? [])].map((h) => h.toLowerCase()))
  const topics = new Map(config.topics.map((t) => [t.id, t.label]))
  const dateFmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(config.locale, { ...opts, timeZone: config.time_zone })
  return {
    config,
    journalPath,
    apiPath: trim(config.paths.api),
    dataElementId: config.data_element_id ?? 'journal-kit-data',
    storagePrefix: config.storage_prefix ?? `${config.site_id}-journal`,
    copy: (key, vars = {}) => {
      const raw = config.copy?.[key] ?? DEFAULT_COPY[key]
      return raw.replace(/\{(\w+)\}/g, (all, k: string) => (k === 'journal' ? config.journal_name : vars[k] ?? all))
    },
    topicLabel: (id) => topics.get(id) ?? id,
    layoutLabel: (layout) => config.layouts?.[layout]?.label ?? contract.layouts[layout]?.label ?? layout,
    articlePath: (slug) => `${journalPath}/${encodeURIComponent(slug)}${config.paths.trailing_slash === false ? '' : '/'}`,
    isExternal: (href) => {
      const m = /^https?:\/\/([^/:?#]+)/i.exec(href)
      return Boolean(m && !hosts.has(m[1].toLowerCase()))
    },
    formatDate: (iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) => {
      if (!iso) return ''
      const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso)
      return Number.isNaN(d.getTime()) ? '' : dateFmt(opts).format(d)
    },
    formatDateTime: (iso) => {
      const d = new Date(iso)
      return Number.isNaN(d.getTime()) ? iso : dateFmt({ dateStyle: 'medium', timeStyle: 'short' }).format(d)
    },
  }
}

/** Same rules as the server, applied again at render time as defence in depth. */
export function resolvePresentation(post: { layout: Layout; palette?: Palette | null; hero?: { style?: HeroStyle | null; image?: unknown } | null }) {
  const d = contract.layouts[post.layout] ?? contract.layouts.story
  const palette: Palette = post.palette && post.palette in contract.palettes ? post.palette : d.palette
  const image = (post.hero?.image ?? null) as import('./types').MediaRef | null
  let style: HeroStyle = post.hero?.style ?? (image ? d.hero_with_image : d.hero_without_image)
  if (style !== 'typographic' && !image) style = 'typographic'
  return { palette, heroStyle: style, heroImage: image }
}
