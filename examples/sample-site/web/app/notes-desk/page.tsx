import type { Metadata } from 'next'
import JournalDesk from 'journal-kit/react/desk'
import { notesSite } from '../../site'

export const metadata: Metadata = { title: 'Notes desk', robots: { index: false, follow: false } }

export default function NotesDeskPage() {
  return <JournalDesk site={notesSite} />
}
