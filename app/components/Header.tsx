'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { NAV, ORG } from '../lib/constants'
import Icon from './Icon'
import Logo from './Logo'

/** Active for the exact route (with or without trailing slash) and, for the Journal, its articles. */
function isActive(pathname: string | null, href: string) {
  if (!pathname) return false
  const path = pathname.replace(/\/+$/, '') || '/'
  return path === href || (href === '/blog' && path.startsWith('/blog/'))
}

export default function Header() {
  const [open, setOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const pathname = usePathname()

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => { setOpen(false) }, [pathname])
  // Escape closes the menu and returns focus to its button.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      document.querySelector<HTMLButtonElement>('.mobile-toggle')?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [open])

  return (
    <header
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 100,
        background: 'rgba(255,255,255,0.92)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        borderBottom: '1px solid rgba(76, 122, 76, 0.12)',
        boxShadow: scrolled ? '0 2px 24px rgba(15,26,16,0.06)' : 'none',
        transition: 'box-shadow .25s ease',
      }}
    >
      <div className="container flex-between header-bar" style={{ minHeight: 64, padding: '0 1.5rem', gap: '0.5rem' }}>
        {/* Logo */}
        <Link href="/" aria-label={`${ORG.name}, Chennai — home`} style={{ textDecoration: 'none', flexShrink: 0 }}>
          <Logo />
        </Link>

        {/* Desktop nav */}
        <nav aria-label="Primary" className="desktop-nav" style={{ display: 'flex', alignItems: 'center', gap: '0.125rem' }}>
          {NAV.map((item) => {
            const active = isActive(pathname, item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className="nav-link"
                style={{
                  fontWeight: active ? 500 : 400,
                  color: active ? 'var(--color-primary)' : 'var(--color-ink-muted)',
                  textDecoration: 'none',
                  transition: 'color .15s ease',
                  letterSpacing: '-0.005em',
                }}
              >
                {item.label}
              </Link>
            )
          })}
          <Link
            href="/donate"
            className="btn btn-primary"
            style={{
              marginLeft: '0.5rem', fontWeight: 500, fontSize: '0.875rem',
              padding: '0.5rem 1.25rem', minHeight: 0, whiteSpace: 'nowrap',
            }}
          >
            Donate
          </Link>
        </nav>

        {/* Mobile toggle */}
        <button
          type="button"
          className="mobile-toggle"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="mobile-nav"
          onClick={() => setOpen((v) => !v)}
          style={{
            background: 'transparent', border: 0, cursor: 'pointer',
            padding: '0.5rem', color: 'var(--color-ink)',
            minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center',
            display: 'none',
          }}
        >
          <Icon name={open ? 'x' : 'menu'} size={22} />
        </button>
      </div>

      {/* Mobile nav */}
      <div
        id="mobile-nav"
        className="mobile-nav"
        hidden={!open}
        style={{
          display: open ? 'block' : 'none',
          borderTop: '1px solid var(--color-border)',
          background: '#fff',
        }}
      >
        <nav aria-label="Mobile" style={{ padding: '0.25rem 1.25rem 1.25rem' }}>
          {NAV.map((item, i) => {
            const active = isActive(pathname, item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                style={{
                  display: 'block',
                  padding: '1rem 0.25rem',
                  borderBottom: i < NAV.length - 1 ? '1px solid rgba(76,122,76,0.1)' : undefined,
                  fontWeight: active ? 500 : 400,
                  fontSize: '0.95rem',
                  color: active ? 'var(--color-primary)' : 'var(--color-ink-muted)',
                  textDecoration: 'none',
                }}
              >
                {item.label}
              </Link>
            )
          })}
          <Link href="/donate" className="btn btn-primary btn-block" style={{ marginTop: '1rem' }}>
            Donate
          </Link>
        </nav>
      </div>

      <style jsx>{`
        /* Ten primary items need ~1,130px beside the logo. Tighten spacing just above the
           breakpoint, and switch to the menu button below it, so labels never wrap. */
        :global(.desktop-nav .nav-link) {
          padding: 0.5rem 0.5rem;
          font-size: 0.875rem;
          white-space: nowrap;
        }
        @media (max-width: 1240px) {
          :global(.desktop-nav .nav-link) { padding: 0.5rem 0.4rem; }
        }
        @media (max-width: 1180px) {
          :global(.desktop-nav) { display: none !important; }
          .mobile-toggle { display: inline-flex !important; }
        }
        @media (min-width: 1181px) {
          :global(.mobile-nav) { display: none !important; }
        }
        /* 360px phones: the full name, logo and a 44px menu button must fit side by side. */
        @media (max-width: 400px) {
          .header-bar { padding: 0 0.75rem !important; }
        }
        :global(.nav-link:hover) {
          color: var(--color-primary) !important;
          text-decoration: none !important;
        }
      `}</style>
    </header>
  )
}
