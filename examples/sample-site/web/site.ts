import type { SiteConfig } from 'journal-kit'
import site from '../site.json'

/** The sample site's journal configuration: the same site.json the PHP connector loads. */
export const notesSite = site as unknown as SiteConfig
