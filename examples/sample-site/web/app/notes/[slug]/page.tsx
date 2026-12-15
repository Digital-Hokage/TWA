import type { Metadata } from 'next'
import JournalArticle from 'journal-kit/react/article'
import { notesSite } from '../../../site'

/** Article shell: exported once as notes/__shell/index.html; connector/page.php fills in each article. */
export const dynamicParams = false
export function generateStaticParams() {
  return [{ slug: '__shell' }]
}
export const metadata: Metadata = { title: null, description: null, openGraph: null, twitter: null, robots: null, alternates: null }

export default function NoteArticlePage() {
  return <JournalArticle site={notesSite} />
}
