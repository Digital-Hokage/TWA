import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: { default: 'Kestrel Valley Makerspace (sample)', template: '%s — Kestrel Valley Makerspace (sample)' },
  description: 'A fictional makerspace used to check that journal-kit works for a second site.',
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body>
        <header className="site-header">
          <a className="brand" href="/">Kestrel Valley Makerspace</a>
          <nav aria-label="Main">
            <a href="/notes/">Workshop Notes</a>
            <a href="/visit/">Visit</a>
          </nav>
        </header>
        <main id="main">{children}</main>
        <footer className="site-footer">Sample site for journal-kit portability checks. Fictional organisation; not a real makerspace.</footer>
      </body>
    </html>
  )
}
