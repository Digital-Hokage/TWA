/**
 * TWA Chennai's journal configuration for the React components.
 * The same site.json configures the PHP connector (php/bootstrap.php), so branding,
 * topics, paths and copy are defined once. It holds no secrets: it ships to browsers.
 */
import type { SiteConfig } from 'journal-kit'
import site from './site.json'

export const twaJournalSite = site as unknown as SiteConfig
