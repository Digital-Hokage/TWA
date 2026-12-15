'use client'

/* eslint-disable @next/next/no-img-element -- images are served as-is from the site's media folders */
import { useEffect, useMemo, useState } from 'react'
import { Icon, type IconName } from './icons'
import { Inline } from './inline'
import { loadPublishedPosts } from './data'
import { JournalSiteProvider, useJournalSite } from './context'
import { resolvePresentation, type SiteConfig } from './site'
import type { JournalPost } from './types'

const CARD_ICON: Record<string, { key: 'story_card' | 'guide_card' | 'event_card'; fallback: IconName }> = {
  story: { key: 'story_card', fallback: 'heart' },
  guide: { key: 'guide_card', fallback: 'book-open' },
  event: { key: 'event_card', fallback: 'calendar' },
}

function CardMedia({ post, large }: { post: JournalPost; large?: boolean }) {
  const site = useJournalSite()
  const { heroImage, palette } = resolvePresentation(post)
  if (heroImage) {
    return (
      <div className="jr-card-media">
        <img src={heroImage.src} alt="" loading={large ? 'eager' : 'lazy'} decoding="async" />
      </div>
    )
  }
  const icon = CARD_ICON[post.layout] ?? CARD_ICON.story
  return (
    <div className="jr-card-media jr-card-media--type" data-palette={palette} aria-hidden="true">
      <Icon name={site.config.icons?.[icon.key] ?? icon.fallback} size={large ? 48 : 32} strokeWidth={1.4} />
    </div>
  )
}

function Card({ post, featured }: { post: JournalPost; featured?: boolean }) {
  const site = useJournalSite()
  const { palette } = resolvePresentation(post)
  const href = site.articlePath(post.slug)
  return (
    <article className={`jr-card${featured ? ' jr-card--featured' : ''}`} data-palette={palette}>
      <CardMedia post={post} large={featured} />
      <div className="jr-card-body">
        <p className="jr-card-kicker">
          {featured && <span className="jr-badge">{site.copy('featured_badge')}</span>}
          {site.layoutLabel(post.layout)}
          {post.topics[0] && <> · {site.topicLabel(post.topics[0])}</>}
        </p>
        {featured ? (
          <h2 className="jr-card-title"><a href={href}>{post.title}</a></h2>
        ) : (
          <h3 className="jr-card-title"><a href={href}>{post.title}</a></h3>
        )}
        <p className="jr-card-summary">{post.dek || post.summary}</p>
        <p className="jr-card-meta">
          {post.published_at && <time dateTime={post.published_at}>{site.formatDate(post.published_at, { day: 'numeric', month: 'short', year: 'numeric' })}</time>}
          <span aria-hidden="true"> · </span>
          <span>{post.reading_minutes} min read</span>
          {post.review && post.health_content && <><span aria-hidden="true"> · </span><span>{site.copy('sensitive_reviewed_badge')}</span></>}
        </p>
      </div>
    </article>
  )
}

function Landing() {
  const site = useJournalSite()
  const [posts, setPosts] = useState<JournalPost[] | null | 'error'>(null)
  const [topic, setTopic] = useState<string>('all')
  const topics = site.config.topics

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('topic')
    if (t && topics.some((x) => x.id === t)) setTopic(t)
    loadPublishedPosts(site).then(setPosts)
  }, [site, topics])

  const chooseTopic = (t: string) => {
    setTopic(t)
    const url = new URL(window.location.href)
    if (t === 'all') url.searchParams.delete('topic')
    else url.searchParams.set('topic', t)
    window.history.replaceState(window.history.state, '', url.toString())
  }

  const list = useMemo(() => (Array.isArray(posts) ? posts : []), [posts])
  const featured = useMemo(() => list.find((p) => p.featured) ?? list[0] ?? null, [list])
  const available = useMemo(() => topics.filter((t) => list.some((p) => p.topics.includes(t.id))), [list, topics])
  const filtered = topic === 'all' ? list.filter((p) => p !== featured) : list.filter((p) => p.topics.includes(topic))
  const cta = site.config.landing_cta
  const lead = site.copy('landing_text')

  return (
    <div className="jr-landing jr-root">
      <section className="jr-landing-hero">
        <div className="jr-wrap">
          <p className="jr-eyebrow">{site.copy('landing_eyebrow')}</p>
          <h1>{site.copy('landing_title')}</h1>
          {lead && <p className="jr-landing-text">{lead}</p>}
        </div>
      </section>

      <div className="jr-wrap jr-landing-body">
        {posts === null && (
          <div aria-busy="true" aria-live="polite" className="jr-landing-loading">
            <span className="jr-sr-only">Loading stories…</span>
            <div className="jr-skel jr-skel-card" />
          </div>
        )}

        {posts === 'error' && (
          <div className="jr-empty" role="status">
            <h2>{site.copy('landing_error_title')}</h2>
            <p><Inline text={site.copy('landing_error_text')} /></p>
          </div>
        )}

        {Array.isArray(posts) && posts.length === 0 && (
          <div className="jr-empty" role="status">
            <h2>{site.copy('landing_empty_title')}</h2>
            <p><Inline text={site.copy('landing_empty_text')} /></p>
          </div>
        )}

        {list.length > 0 && (
          <>
            {topic === 'all' && featured && (
              <section aria-label="Featured story" className="jr-featured">
                <Card post={featured} featured />
              </section>
            )}

            {available.length > 0 && (
              <div className="jr-filter" role="group" aria-label={site.copy('filter_label')}>
                <button type="button" aria-pressed={topic === 'all'} onClick={() => chooseTopic('all')}>{site.copy('filter_all')}</button>
                {available.map((t) => (
                  <button key={t.id} type="button" aria-pressed={topic === t.id} onClick={() => chooseTopic(t.id)}>
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            <section aria-label={topic === 'all' ? 'Latest stories' : `${site.topicLabel(topic)} stories`}>
              <p className="jr-sr-only" aria-live="polite">
                {topic === 'all' ? 'Showing all stories' : `Showing ${filtered.length} ${site.topicLabel(topic)} ${filtered.length === 1 ? 'story' : 'stories'}`}
              </p>
              {filtered.length > 0 ? (
                <div className="jr-grid">
                  {filtered.map((p) => <Card key={p.slug} post={p} />)}
                </div>
              ) : (
                <p className="jr-muted jr-filter-empty">{site.copy('filter_empty')}</p>
              )}
            </section>
          </>
        )}

        {cta && (
          <aside className="jr-landing-cta" aria-label={cta.title}>
            <div>
              <p className="jr-cta-title">{cta.title}</p>
              {cta.text && <p>{cta.text}</p>}
            </div>
            <a href={cta.href} className="jr-btn jr-btn--primary">{cta.label} {cta.icon && <Icon name={cta.icon} size={16} />}</a>
          </aside>
        )}
      </div>
    </div>
  )
}

/** The journal landing page ({journal}/): featured story, topic filters and cards. */
export default function JournalLanding({ site }: { site: SiteConfig }) {
  return (
    <JournalSiteProvider site={site}>
      <Landing />
    </JournalSiteProvider>
  )
}
