import type { HeroStyle, Layout, Palette } from '../contract'

export type PostState = 'draft' | 'published' | 'unpublished'

export type RevisionMeta = {
  revision: number
  base_revision: number | null
  actor_id: string
  actor_name?: string | null
  actor_role: string
  actor_type?: string
  created_at: string
  submitted_by: Record<string, string> | null
}

export type ReviewMeta = {
  revision: number
  decision: 'approved' | 'changes_requested'
  reviewer_name: string
  reviewer_credentials: string | null
  notes: string | null
  actor_id: string
  actor_name?: string | null
  created_at: string
}

export type Media = { src: string; alt?: string; caption?: string; credit?: string; decorative?: boolean; focal?: 'center' | 'top' | 'bottom' }

export type Article = {
  schema_version?: string
  site_id?: string
  external_post_id: string
  slug: string
  title: string
  dek?: string | null
  summary: string
  layout: Layout
  palette?: Palette | null
  hero?: { style?: HeroStyle | null; image?: Media | null; kicker?: string | null } | null
  topics: string[]
  health_content?: boolean
  language?: string
  byline: { authors: { name: string; role?: string }[] }
  event?: { start_date: string; end_date?: string; location?: string } | null
  sources?: { title: string; url?: string; publisher?: string; accessed?: string }[]
  seo?: { title?: string; description?: string; social_image?: Media | null } | null
  editor_notes?: string | null
  blocks: Block[]
  featured?: boolean
}

export type Block = { type: string; [key: string]: unknown }

export type PostStatus = {
  site_id: string
  external_post_id: string
  slug: string
  title: string | null
  layout: Layout | null
  status: PostState
  latest_revision: number
  published_revision: number | null
  has_unpublished_changes: boolean
  public_url: string | null
  featured: boolean
  agent_involved: boolean
  review: {
    required: boolean
    health_content: boolean
    reason: string
    latest_revision_decision: { decision: string; reviewer_name: string; reviewer_credentials: string | null; notes: string | null; reviewed_at: string } | null
  }
  publish_blockers: string[]
  revisions: RevisionMeta[]
  reviews: ReviewMeta[]
  created_by: string
  created_by_name?: string | null
  created_at: string
  updated_at: string
  published_at: string | null
  content?: Article
}

export type Caps = {
  site_id: string
  site_name: string
  journal_name: string
  api_version: string
  kit: { name: string; version: string }
  schema_versions: string[]
  caller: { actor: string; name: string; role: string; via: 'session' | 'token'; permissions: string[] }
  accounts: boolean
  uploads: false | { max_bytes: number; extensions: string[] }
  layouts: { id: Layout; label: string }[]
  topics: string[]
  health_topics: string[]
  topic_details: { id: string; label: string; sensitive?: boolean }[]
  languages: string[]
  media: { site_paths: string[]; approved_hosts: string[] }
  review_policy: string
  limits: { max_blocks: number; max_topics: number; preview_ttl_seconds: number }
}

export type StaffUser = {
  id: string
  actor_id: string
  email: string
  name: string
  role: string
  must_change_password: boolean
  disabled: boolean
  created_by: string | null
  created_at: string | null
  last_login_at: string | null
}

export type Upload = { src: string; width: number; height: number; bytes: number; uploaded_at: string; uploaded_by: string; original_name: string }
