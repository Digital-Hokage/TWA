/**
 * Typed access to contract/contract.json, the single source of truth shared with the PHP core:
 * layout presets, palettes, hero styles, block definitions, roles and limits.
 */
import contractJson from '../contract/contract.json'

export type Layout = 'story' | 'guide' | 'event'
export type Palette = 'sage' | 'rose' | 'ocean' | 'sunrise' | 'ink'
export type HeroStyle = 'immersive' | 'split' | 'banner' | 'typographic'
export type BlockType =
  | 'heading' | 'paragraph' | 'quote' | 'image' | 'gallery' | 'list' | 'checklist' | 'faq' | 'quiz'
  | 'callout' | 'timeline' | 'highlights' | 'cta' | 'divider'

export interface LayoutPreset {
  label: string
  description: string
  palette: Palette
  hero_with_image: HeroStyle
  hero_without_image: HeroStyle
  always_sensitive: boolean
  requires: string[]
}

export interface Contract {
  kit: 'journal-kit'
  kit_version: string
  api_version: string
  schema_versions: string[]
  identifiers: Record<string, string | number>
  reserved_slugs: string[]
  limits: Record<string, unknown>
  layouts: Record<Layout, LayoutPreset>
  palettes: Record<Palette, { accent: string; soft: string; line: string; hero_bg: string }>
  hero_styles: Record<HeroStyle, { label: string; needs_image: boolean }>
  inline_formatting: string[]
  blocks: Record<BlockType, { interactive: boolean; fields: Record<string, string>; keyboard?: string; notes?: string }>
  roles: Record<'agent' | 'editor' | 'publisher', string[]>
  review_policies: Record<string, string>
  workflow: { states: string[]; rules: string[] }
  errors: Record<string, number>
}

export const contract = contractJson as unknown as Contract
export const KIT_VERSION = contract.kit_version
export const LAYOUTS = Object.keys(contract.layouts) as Layout[]
export const PALETTES = Object.keys(contract.palettes) as Palette[]
export const HERO_STYLES = Object.keys(contract.hero_styles) as HeroStyle[]
export const BLOCK_TYPES = Object.keys(contract.blocks) as BlockType[]
