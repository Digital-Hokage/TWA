/**
 * Reader-facing article model (schema 1.0), as served by GET {api}/public/posts/{slug}
 * and injected into article pages. Content is structured data only: no HTML, scripts or CSS
 * ever reach the page; trusted components render every block.
 */
import type { HeroStyle, Layout, Palette } from './contract'

export interface MediaRef {
  src: string
  alt: string
  caption?: string
  credit?: string
  decorative?: boolean
  focal?: 'center' | 'top' | 'bottom'
}

export type Block =
  | { type: 'heading'; text: string; level: 2 | 3; id: string }
  | { type: 'paragraph'; text: string; lead?: boolean }
  | { type: 'quote'; text: string; attribution?: string; role?: string; style?: 'pull' | 'block' }
  | { type: 'image'; image: MediaRef; width?: 'content' | 'wide' | 'full' }
  | { type: 'gallery'; title?: string; images: MediaRef[] }
  | { type: 'list'; style?: 'bullet' | 'number'; items: string[] }
  | { type: 'checklist'; title?: string; items: { text: string; note?: string }[] }
  | { type: 'faq'; title?: string; items: { question: string; answer: string }[] }
  | { type: 'quiz'; title?: string; questions: { prompt: string; options: string[]; answer: number; explanation: string }[] }
  | { type: 'callout'; tone?: 'info' | 'warning' | 'success' | 'note'; title?: string; text: string }
  | { type: 'timeline'; title?: string; items: { time: string; title: string; text?: string; image?: MediaRef }[] }
  | { type: 'highlights'; title?: string; items: { value: string; label: string }[] }
  | { type: 'cta'; title: string; text?: string; label: string; href: string }
  | { type: 'divider' }

export interface JournalPost {
  slug: string
  url: string
  title: string
  dek?: string | null
  summary: string
  layout: Layout
  palette: Palette
  hero: { style: HeroStyle; image?: MediaRef | null; kicker?: string | null }
  topics: string[]
  health_content: boolean
  language: string
  byline: { authors: { name: string; role?: string }[] }
  event?: { start_date: string; end_date?: string; location?: string } | null
  sources?: { title: string; url?: string; publisher?: string; accessed?: string }[]
  blocks?: Block[]
  published_at?: string | null
  updated_at?: string | null
  review?: { name: string; credentials?: string | null; reviewed_at: string } | null
  ai_assisted: boolean
  reading_minutes: number
  featured: boolean
  preview?: { revision: number; latest_revision: number; status: string; submitted_by: string; submitted_at: string }
}

export type JournalPageData =
  | { view: 'article'; post: JournalPost }
  | { view: 'gone' }
  | { view: 'preview_invalid' }
