'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { resolveSite, type ResolvedSite, type SiteConfig } from './site'

const SiteContext = createContext<ResolvedSite | null>(null)

/** Provides the resolved site configuration to every journal-kit component below it. */
export function JournalSiteProvider({ site, children }: { site: SiteConfig; children: ReactNode }) {
  const resolved = useMemo(() => resolveSite(site), [site])
  return <SiteContext.Provider value={resolved}>{children}</SiteContext.Provider>
}

export function useJournalSite(): ResolvedSite {
  const s = useContext(SiteContext)
  if (!s) throw new Error('journal-kit components must be rendered inside <JournalSiteProvider> (or a journal-kit page component).')
  return s
}
