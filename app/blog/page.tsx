import type { Metadata } from 'next'
import Header from '../components/Header'
import Footer from '../components/Footer'
import JournalLanding from 'journal-kit/react/landing'
import { twaJournalSite } from '../../integrations/twa-journal/site'

export const metadata: Metadata = {
  title: 'Journal',
  description:
    'The TWA Journal: patient and family stories, practical thalassemia awareness guides, and notes from TWA Chennai events.',
  alternates: { canonical: '/blog/' },
  openGraph: {
    type: 'website',
    url: '/blog/',
    siteName: 'TWA Chennai',
    title: 'TWA Journal — stories, guides and events',
    description: 'Patient and family stories, thalassemia awareness guides and event journals from TWA Chennai.',
    images: [{ url: '/og-image.jpg', width: 1200, height: 630, alt: 'Thalassaemia Welfare Association, Chennai' }],
  },
}

export default function BlogPage() {
  return (
    <>
      <Header />
      <main id="main">
        <JournalLanding site={twaJournalSite} />
      </main>
      <Footer />
    </>
  )
}
