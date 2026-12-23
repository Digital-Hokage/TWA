import type { Metadata } from 'next'
import Link from 'next/link'
import Header from './components/Header'
import Footer from './components/Footer'
import { CONTACT, telHref } from './lib/constants'

export const metadata: Metadata = {
  title: 'Page not found',
  description: 'The page you were looking for is not here. Find our programmes, the Journal, ways to donate and how to reach us.',
  robots: { index: false, follow: true },
}

const LINKS = [
  { href: '/', label: 'Home' },
  { href: '/programs', label: 'Our programmes' },
  { href: '/blog', label: 'TWA Journal' },
  { href: '/donate', label: 'Donate' },
  { href: '/contact', label: 'Contact us' },
]

/** Served as 404.html by the host (ErrorDocument 404) for any unknown address. */
export default function NotFound() {
  return (
    <>
      <Header />
      <main id="main">
        <section className="section">
          <div className="container-narrow" style={{ textAlign: 'center' }}>
            <span className="eyebrow">Error 404</span>
            <h1>We couldn&apos;t find that page.</h1>
            <p className="lead" style={{ margin: '1rem auto 0' }}>
              It may have moved, or the link may be mistyped. These pages can help:
            </p>
            <ul style={{ listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: '0.6rem', justifyContent: 'center', marginTop: '2rem' }}>
              {LINKS.map((l) => (
                <li key={l.href}><Link href={l.href} className="btn btn-outline">{l.label}</Link></li>
              ))}
            </ul>
            <p style={{ marginTop: '2rem', color: 'var(--color-text-muted)' }}>
              Still stuck? Call <a href={telHref(CONTACT.phonePrimary)}>{CONTACT.phonePrimary}</a> or
              write to <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>.
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </>
  )
}
