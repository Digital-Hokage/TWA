import type { Metadata } from 'next'
import Header from '../../components/Header'
import Footer from '../../components/Footer'
import JournalArticle from 'journal-kit/react/article'
import { twaJournalSite } from '../../../integrations/twa-journal/site'

/**
 * Article SHELL. The static export emits exactly one file, blog/__shell/index.html.
 * On the server, api/page.php (journal-kit Pages) serves it for every /blog/<slug>/ and /blog/preview/
 * request, adding that article's <title>, description, canonical URL, Open Graph tags
 * and the article JSON. The shell therefore deliberately renders no per-page meta
 * tags of its own (all set to null) so nothing is duplicated or overridden.
 */
export const dynamicParams = false

export function generateStaticParams() {
  return [{ slug: '__shell' }]
}

export const metadata: Metadata = {
  title: null,
  description: null,
  keywords: null,
  openGraph: null,
  twitter: null,
  robots: null,
  alternates: null,
}

export default function JournalArticlePage() {
  return (
    <>
      <Header />
      <main id="main">
        <JournalArticle site={twaJournalSite} />
      </main>
      <Footer />
    </>
  )
}
