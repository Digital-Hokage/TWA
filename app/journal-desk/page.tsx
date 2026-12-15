import type { Metadata } from 'next'
import Header from '../components/Header'
import Footer from '../components/Footer'
import JournalDesk from 'journal-kit/react/desk'
import { twaJournalSite } from '../../integrations/twa-journal/site'

export const metadata: Metadata = {
  title: 'Journal desk',
  description: 'TWA Journal editorial desk (staff only).',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
}

export default function JournalDeskPage() {
  return (
    <>
      <Header />
      <main id="main">
        <JournalDesk site={twaJournalSite} />
      </main>
      <Footer />
    </>
  )
}
