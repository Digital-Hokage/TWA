import type { Metadata } from 'next'
import JournalLanding from 'journal-kit/react/landing'
import { notesSite } from '../../site'

export const metadata: Metadata = { title: 'Workshop Notes', alternates: { canonical: '/notes/' } }

export default function NotesPage() {
  return <JournalLanding site={notesSite} />
}
