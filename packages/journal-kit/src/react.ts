/**
 * journal-kit/react — client components. Each takes the site configuration (site.json) as `site`.
 *
 *   <JournalLanding site={site} />   the journal home: featured story, topic filters, cards
 *   <JournalArticle site={site} />   one article, preview or "gone" page (reads data injected by the server)
 *   <JournalDesk site={site} />      the staff desk: preview, review, publish, unpublish
 *
 * Import 'journal-kit/styles.css' once, and set the --jr-* tokens to theme it.
 * Pages should import one component each from 'journal-kit/react/landing', '/article' or '/desk',
 * so a page never ships another page's code (this barrel bundles all of them).
 */
export { default as JournalLanding } from './JournalLanding'
export { default as JournalArticle } from './JournalArticle'
export { default as JournalDesk } from './JournalDesk'
export { default as Blocks } from './Blocks'
export { JournalSiteProvider, useJournalSite } from './context'
export { Icon } from './icons'
export { Inline, safeHref, stripInline } from './inline'
