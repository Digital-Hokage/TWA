/**
 * journal-kit — framework-free entry point: the contract, article types and site helpers.
 * React components are in 'journal-kit/react'; styles in 'journal-kit/styles.css'.
 */
export { contract, KIT_VERSION, LAYOUTS, PALETTES, HERO_STYLES, BLOCK_TYPES } from './contract'
export type { Contract, Layout, Palette, HeroStyle, BlockType, LayoutPreset } from './contract'
export type { Block, JournalPost, JournalPageData, MediaRef } from './types'
export { DEFAULT_COPY, resolveSite, resolvePresentation } from './site'
export type { SiteConfig, SiteTopic, SiteLink, SiteCta, CopyKey, ResolvedSite } from './site'
export { readInjectedData, loadArticleData, loadPublishedPosts } from './data'
export type { IconName } from './icons'
