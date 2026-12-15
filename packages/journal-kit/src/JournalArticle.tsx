'use client'

/* eslint-disable @next/next/no-img-element -- images are served as-is from the site's media folders */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Blocks from './Blocks'
import { Icon } from './icons'
import { Inline, safeHref } from './inline'
import { loadArticleData } from './data'
import { JournalSiteProvider, useJournalSite } from './context'
import { resolvePresentation, type SiteConfig } from './site'
import type { Block, JournalPageData, JournalPost } from './types'

type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'not_found' } | { kind: 'data'; data: JournalPageData }

const objectPosition = (focal?: string) => (focal === 'top' ? '50% 20%' : focal === 'bottom' ? '50% 80%' : '50% 50%')

function Hero({ post }: { post: JournalPost }) {
  const site = useJournalSite()
  const { heroStyle, heroImage } = resolvePresentation(post)
  const kicker = post.hero.kicker ?? site.layoutLabel(post.layout)
  const eventLine = post.layout === 'event' && post.event ? (
    <p className="jr-event-meta">
      <span><Icon name="calendar" size={16} /> {site.formatDate(post.event.start_date)}{post.event.end_date && post.event.end_date !== post.event.start_date ? ` – ${site.formatDate(post.event.end_date)}` : ''}</span>
      {post.event.location && <span><Icon name="map-pin" size={16} /> {post.event.location}</span>}
    </p>
  ) : null
  const text = (
    <div className="jr-hero-text">
      <p className="jr-kicker">{kicker}</p>
      <h1 className="jr-title">{post.title}</h1>
      {post.dek && <p className="jr-dek">{post.dek}</p>}
      {eventLine}
    </div>
  )
  const img = heroImage ? (
    <img className="jr-hero-img" src={heroImage.src} alt={heroImage.decorative ? '' : heroImage.alt} style={{ objectPosition: objectPosition(heroImage.focal) }} />
  ) : null

  if (heroStyle === 'immersive' && img) {
    return (
      <header className="jr-hero jr-hero--immersive">
        {img}
        <div className="jr-hero-scrim" aria-hidden="true" />
        <div className="jr-container">{text}</div>
        {heroImage?.credit && <p className="jr-hero-credit">{heroImage.credit}</p>}
      </header>
    )
  }
  if (heroStyle === 'split' && img) {
    return (
      <header className="jr-hero jr-hero--split">
        <div className="jr-container jr-split">
          {text}
          <figure className="jr-split-figure">
            {img}
            {heroImage?.credit && <figcaption>{heroImage.credit}</figcaption>}
          </figure>
        </div>
      </header>
    )
  }
  if (heroStyle === 'banner' && img) {
    return (
      <header className="jr-hero jr-hero--banner">
        <figure className="jr-banner-figure">
          {img}
          {heroImage?.credit && <figcaption>{heroImage.credit}</figcaption>}
        </figure>
        <div className="jr-container">{text}</div>
      </header>
    )
  }
  return (
    <header className="jr-hero jr-hero--typographic">
      <div className="jr-container">{text}</div>
    </header>
  )
}

function Byline({ post }: { post: JournalPost }) {
  const site = useJournalSite()
  const authors = post.byline.authors
  return (
    <div className="jr-byline">
      <p className="jr-byline-main">
        <span>
          By{' '}
          {authors.map((a, i) => (
            <span key={i}>
              {i > 0 && (i === authors.length - 1 ? ' and ' : ', ')}
              <strong>{a.name}</strong>
              {a.role && <span className="jr-byline-role">, {a.role}</span>}
            </span>
          ))}
        </span>
        {post.published_at && (
          <span>
            <time dateTime={post.published_at}>{site.formatDate(post.published_at)}</time>
            {post.updated_at && <> · Updated <time dateTime={post.updated_at}>{site.formatDate(post.updated_at)}</time></>}
          </span>
        )}
        <span>{post.reading_minutes} min read</span>
      </p>
      {post.topics.length > 0 && (
        <ul className="jr-topics" aria-label="Topics">
          {post.topics.map((t) => (
            <li key={t}><a href={`${site.journalPath}/?topic=${encodeURIComponent(t)}`}>{site.topicLabel(t)}</a></li>
          ))}
        </ul>
      )}
      {post.review && (
        <p className="jr-reviewed">
          <Icon name="check-circle" size={16} />{' '}
          {site.copy(post.health_content ? 'sensitive_reviewed_by' : 'reviewed_by')}{' '}
          <strong>{post.review.name}</strong>
          {post.review.credentials && <>, {post.review.credentials}</>}
          {' '}on <time dateTime={post.review.reviewed_at}>{site.formatDate(post.review.reviewed_at)}</time>
        </p>
      )}
    </div>
  )
}

function Contents({ blocks }: { blocks: Block[] }) {
  const site = useJournalSite()
  const sections = useMemo(
    () => blocks.filter((b): b is Extract<Block, { type: 'heading' }> => b.type === 'heading' && b.level === 2),
    [blocks],
  )
  const [active, setActive] = useState<string | null>(null)
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const els = sections.map((s) => document.getElementById(s.id)).filter(Boolean) as HTMLElement[]
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0]) setActive(visible[0].target.id)
      },
      { rootMargin: '-80px 0px -65% 0px' },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [sections])
  if (sections.length < 2) return null
  const links = (
    <ol>
      {sections.map((s) => (
        <li key={s.id}>
          <a href={`#${s.id}`} aria-current={active === s.id ? 'location' : undefined}>{s.text}</a>
        </li>
      ))}
    </ol>
  )
  return (
    <>
      <details className="jr-toc jr-toc--mobile">
        <summary>{site.copy('contents_title')} <span className="jr-toc-count">{sections.length} sections</span></summary>
        <nav aria-label={site.copy('contents_title')}>{links}</nav>
      </details>
      <nav className="jr-toc jr-toc--desktop" aria-label={site.copy('contents_title')}>
        <p className="jr-toc-title">{site.copy('contents_title')}</p>
        {links}
      </nav>
    </>
  )
}

function Sources({ post }: { post: JournalPost }) {
  const site = useJournalSite()
  if (!post.sources?.length) return null
  return (
    <section className="jr-sources" aria-labelledby="jr-sources-h">
      <h2 id="jr-sources-h">Sources</h2>
      <ol>
        {post.sources.map((s, i) => {
          const href = s.url ? safeHref(s.url) : null
          return (
            <li key={i}>
              {href ? <a href={href} rel={site.isExternal(href) ? 'noopener noreferrer' : undefined}>{s.title}</a> : s.title}
              {s.publisher && <span>, {s.publisher}</span>}
              {s.accessed && <span className="jr-muted"> (accessed {site.formatDate(s.accessed)})</span>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function Article({ post }: { post: JournalPost }) {
  const site = useJournalSite()
  const { palette } = resolvePresentation(post)
  const blocks = post.blocks ?? []
  const storageKey = `${site.storagePrefix}:${post.slug}`
  const links = site.config.article_links ?? []
  useEffect(() => {
    document.title = `${post.title}${site.config.seo.title_suffix}`
  }, [post.title, site])
  return (
    <article className={`jr jr-root jr-layout-${post.layout}`} data-palette={palette} lang={post.language}>
      {post.preview && (
          <div className="jr-preview-banner" role="status">
            <strong>Private preview</strong> · revision {post.preview.revision}
            {post.preview.revision !== post.preview.latest_revision && <> (latest is {post.preview.latest_revision})</>}
            {' '}· status: {post.preview.status} · submitted by {post.preview.submitted_by}. Not public and not indexed.
          </div>
        )}
        <Hero post={post} />
        <div className="jr-container">
          <Byline post={post} />
          {post.layout === 'guide' ? (
            <div className="jr-guide-grid">
              <Contents blocks={blocks} />
              <div className="jr-body">
                <Blocks blocks={blocks} storageKey={storageKey} />
              </div>
            </div>
          ) : (
            <div className="jr-body">
              <Blocks blocks={blocks} storageKey={storageKey} />
            </div>
          )}
          <div className="jr-body jr-after">
            {post.health_content && (
              <aside className="jr-callout jr-callout--note" aria-label="Disclaimer">
                <span className="jr-callout-icon" aria-hidden="true"><Icon name={site.config.icons?.sensitive_disclaimer ?? 'info'} size={20} /></span>
                <p><Inline text={site.copy('sensitive_disclaimer_text')} /></p>
              </aside>
            )}
            <Sources post={post} />
            {post.ai_assisted && (
              <p className="jr-ai-note">
                {post.review
                  ? site.copy('ai_note_reviewed', { reviewer: post.review.name })
                  : post.preview
                    ? site.copy('ai_note_unreviewed')
                    : site.copy('ai_note_published')}
              </p>
            )}
            <nav className="jr-article-end" aria-label={`More from ${site.config.journal_name}`}>
              <a href={`${site.journalPath}/`} className="jr-btn jr-btn--outline">{site.copy('back_to_journal')}</a>
              {links.map((l) => (
                <a key={l.href + l.label} href={l.href} className={`jr-btn jr-btn--${l.style ?? 'primary'}`}>
                  {l.label} {l.icon && <Icon name={l.icon} size={16} />}
                </a>
              ))}
            </nav>
          </div>
        </div>
    </article>
  )
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  const site = useJournalSite()
  return (
    <div className="jr-message jr-root">
      <div className="jr-wrap jr-wrap--narrow">
        <p className="jr-kicker">{site.config.journal_name}</p>
        <h1>{title}</h1>
        <div className="jr-message-body">{children}</div>
        <a href={`${site.journalPath}/`} className="jr-btn jr-btn--primary">{site.copy('browse_journal')}</a>
      </div>
    </div>
  )
}

function ArticleView() {
  const site = useJournalSite()
  const [state, setState] = useState<State>({ kind: 'loading' })
  useEffect(() => {
    let live = true
    loadArticleData(site).then((r) => {
      if (!live) return
      if (r === 'error') setState({ kind: 'error' })
      else if (r === 'not_found') setState({ kind: 'not_found' })
      else setState({ kind: 'data', data: r })
    })
    return () => { live = false }
  }, [site])

  if (state.kind === 'loading') {
    return (
      <div className="jr-loading jr-root" aria-busy="true" aria-live="polite">
        <div className="jr-wrap jr-wrap--narrow">
          <span className="jr-sr-only">Loading article…</span>
          <div className="jr-skel jr-skel-k" />
          <div className="jr-skel jr-skel-t" />
          <div className="jr-skel jr-skel-l" />
          <div className="jr-skel jr-skel-l" />
        </div>
      </div>
    )
  }
  if (state.kind === 'error') return <Message title="We couldn’t load this article">{site.copy('error_text')}</Message>
  if (state.kind === 'not_found') return <Message title="Article not found">{site.copy('not_found_text')}</Message>
  const d = state.data
  if (d.view === 'gone') return <Message title="This article is no longer available">{site.copy('gone_text')}</Message>
  if (d.view === 'preview_invalid') return <Message title="This preview link has expired">{site.copy('preview_expired_text')}</Message>
  return <Article post={d.post} />
}

/**
 * The article page body for {journal}/{slug}/ and {journal}/preview/.
 * Render it in the site's exported article shell; the server injects the article data.
 */
export default function JournalArticle({ site }: { site: SiteConfig }) {
  return (
    <JournalSiteProvider site={site}>
      <ArticleView />
    </JournalSiteProvider>
  )
}
