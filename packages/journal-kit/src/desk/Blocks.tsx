'use client'

import { useState } from 'react'
import { contract } from '../contract'
import type { Block, Media } from './types'
import { MediaField, MediaListField, move } from './Media'
import { Check, Select, TextArea, TextInput, useIssues } from './ui'

/**
 * Form definitions for every block in contract.json → blocks. Field names, limits and option
 * lists follow the contract (and the PHP validator); the server still validates everything.
 */
type Spec =
  | { key: string; label: string; kind: 'text'; max: number; required?: boolean; hint?: string }
  | { key: string; label: string; kind: 'area' | 'rich'; max: number; required?: boolean; hint?: string; rows?: number }
  | { key: string; label: string; kind: 'select'; options: { value: string | number; label: string }[]; hint?: string }
  | { key: string; label: string; kind: 'check'; hint?: string }
  | { key: string; label: string; kind: 'media'; caption?: boolean; required?: boolean }
  | { key: string; label: string; kind: 'medialist'; min: number; max: number }
  | { key: string; label: string; kind: 'strings'; min: number; max: number; itemMax: number; rich?: boolean; itemLabel: string }
  | { key: string; label: string; kind: 'objects'; min: number; max: number; itemLabel: string; fields: Spec[]; template: Record<string, unknown> }
  | { key: string; label: string; kind: 'quiz'; min: number; max: number }

const RICH = 'Formatting: **bold**, *italic*, [link text](https://…). Line breaks are kept.'

export const BLOCK_SPECS: Record<string, { label: string; hint?: string; fields: Spec[]; template: Block }> = {
  heading: { label: 'Heading', hint: 'Level-2 headings build the guide contents menu.', template: { type: 'heading', text: '', level: 2 }, fields: [
    { key: 'text', label: 'Heading text', kind: 'text', max: 120, required: true },
    { key: 'level', label: 'Level', kind: 'select', options: [{ value: 2, label: 'Section (H2)' }, { value: 3, label: 'Sub-section (H3)' }] },
    { key: 'id', label: 'Anchor id (optional)', kind: 'text', max: 60, hint: 'lowercase-with-hyphens; made from the text when empty.' },
  ] },
  paragraph: { label: 'Paragraph', template: { type: 'paragraph', text: '' }, fields: [
    { key: 'text', label: 'Text', kind: 'rich', max: 5000, required: true, hint: RICH, rows: 5 },
    { key: 'lead', label: 'Lead paragraph (larger intro text)', kind: 'check' },
  ] },
  quote: { label: 'Quote', template: { type: 'quote', text: '', style: 'pull' }, fields: [
    { key: 'text', label: 'Quote', kind: 'area', max: 600, required: true },
    { key: 'attribution', label: 'Who said it', kind: 'text', max: 80, hint: 'Use a first name or initials unless the person agreed to be named.' },
    { key: 'role', label: 'Their role', kind: 'text', max: 80 },
    { key: 'style', label: 'Style', kind: 'select', options: [{ value: 'pull', label: 'Pull quote' }, { value: 'block', label: 'Block quote' }] },
  ] },
  image: { label: 'Image', template: { type: 'image', image: null, width: 'content' }, fields: [
    { key: 'image', label: 'Image', kind: 'media', caption: true, required: true },
    { key: 'width', label: 'Width', kind: 'select', options: [{ value: 'content', label: 'Text width' }, { value: 'wide', label: 'Wide' }, { value: 'full', label: 'Full width' }] },
  ] },
  gallery: { label: 'Photo gallery', hint: contract.blocks.gallery?.keyboard, template: { type: 'gallery', title: '', images: [] }, fields: [
    { key: 'title', label: 'Gallery title', kind: 'text', max: 120 },
    { key: 'images', label: 'Photos', kind: 'medialist', min: 2, max: 24 },
  ] },
  list: { label: 'List', template: { type: 'list', style: 'bullet', items: [''] }, fields: [
    { key: 'style', label: 'Style', kind: 'select', options: [{ value: 'bullet', label: 'Bullets' }, { value: 'number', label: 'Numbered' }] },
    { key: 'items', label: 'Items', kind: 'strings', min: 1, max: 30, itemMax: 500, rich: true, itemLabel: 'Item' },
  ] },
  checklist: { label: 'Checklist', hint: 'Readers tick items in their own browser; nothing is sent to the site.', template: { type: 'checklist', title: '', items: [{ text: '' }] }, fields: [
    { key: 'title', label: 'Checklist title', kind: 'text', max: 120 },
    { key: 'items', label: 'Items', kind: 'objects', min: 1, max: 40, itemLabel: 'Item', template: { text: '' }, fields: [
      { key: 'text', label: 'Item', kind: 'rich', max: 300, required: true, rows: 2 },
      { key: 'note', label: 'Note (optional)', kind: 'rich', max: 300, rows: 2 },
    ] },
  ] },
  faq: { label: 'Expandable FAQs', template: { type: 'faq', title: '', items: [{ question: '', answer: '' }] }, fields: [
    { key: 'title', label: 'Section title', kind: 'text', max: 120 },
    { key: 'items', label: 'Questions', kind: 'objects', min: 1, max: 30, itemLabel: 'Question', template: { question: '', answer: '' }, fields: [
      { key: 'question', label: 'Question', kind: 'text', max: 200, required: true },
      { key: 'answer', label: 'Answer', kind: 'rich', max: 2000, required: true, hint: RICH, rows: 4 },
    ] },
  ] },
  quiz: { label: 'Quiz', hint: 'Answers are checked in the reader’s browser; scores are not collected.', template: { type: 'quiz', title: '', questions: [{ prompt: '', options: ['', ''], answer: 0, explanation: '' }] }, fields: [
    { key: 'title', label: 'Quiz title', kind: 'text', max: 120 },
    { key: 'questions', label: 'Questions', kind: 'quiz', min: 1, max: 15 },
  ] },
  callout: { label: 'Callout', template: { type: 'callout', tone: 'info', title: '', text: '' }, fields: [
    { key: 'tone', label: 'Tone', kind: 'select', options: [{ value: 'info', label: 'Information' }, { value: 'warning', label: 'Warning' }, { value: 'success', label: 'Good news' }, { value: 'note', label: 'Note' }] },
    { key: 'title', label: 'Title', kind: 'text', max: 120 },
    { key: 'text', label: 'Text', kind: 'rich', max: 1500, required: true, hint: RICH, rows: 3 },
  ] },
  timeline: { label: 'Timeline', template: { type: 'timeline', title: '', items: [{ time: '', title: '' }] }, fields: [
    { key: 'title', label: 'Timeline title', kind: 'text', max: 120 },
    { key: 'items', label: 'Moments', kind: 'objects', min: 1, max: 40, itemLabel: 'Moment', template: { time: '', title: '' }, fields: [
      { key: 'time', label: 'When (e.g. “9:30 AM” or “2019”)', kind: 'text', max: 40, required: true },
      { key: 'title', label: 'What happened', kind: 'text', max: 120, required: true },
      { key: 'text', label: 'Details', kind: 'rich', max: 1000, rows: 2 },
      { key: 'image', label: 'Photo (optional)', kind: 'media', caption: true },
    ] },
  ] },
  highlights: { label: 'Highlights (figures)', hint: 'Only use figures your organisation has confirmed.', template: { type: 'highlights', title: '', items: [{ value: '', label: '' }] }, fields: [
    { key: 'title', label: 'Title', kind: 'text', max: 120 },
    { key: 'items', label: 'Figures', kind: 'objects', min: 1, max: 8, itemLabel: 'Figure', template: { value: '', label: '' }, fields: [
      { key: 'value', label: 'Figure (e.g. “120”)', kind: 'text', max: 24, required: true },
      { key: 'label', label: 'Label', kind: 'text', max: 80, required: true },
    ] },
  ] },
  cta: { label: 'Call to action', template: { type: 'cta', title: '', label: '', href: '' }, fields: [
    { key: 'title', label: 'Title', kind: 'text', max: 120, required: true },
    { key: 'text', label: 'Text', kind: 'rich', max: 300, rows: 2 },
    { key: 'label', label: 'Button label', kind: 'text', max: 40, required: true },
    { key: 'href', label: 'Link', kind: 'text', max: 500, required: true, hint: 'A site path such as /contact/ or an https URL.' },
  ] },
  divider: { label: 'Divider', template: { type: 'divider' }, fields: [] },
}

export function blockSummary(b: Block): string {
  const s = (v: unknown) => (typeof v === 'string' ? v : '')
  const first = s(b.text) || s(b.title) || s((b.image as Media | undefined)?.alt) || (Array.isArray(b.items) ? s((b.items as Record<string, unknown>[])[0]?.question) || s((b.items as Record<string, unknown>[])[0]?.text) || s((b.items as unknown[])[0]) : '')
  return first.replace(/\s+/g, ' ').slice(0, 80)
}

function FieldFor({ spec, value, onChange, path }: { spec: Spec; value: unknown; onChange: (v: unknown) => void; path: string }) {
  const p = `${path}.${spec.key}`
  switch (spec.kind) {
    case 'text':
      return <TextInput label={spec.label} value={value as string} onChange={onChange} path={p} max={spec.max} required={spec.required} hint={spec.hint} />
    case 'area':
    case 'rich':
      return <TextArea label={spec.label} value={value as string} onChange={onChange} path={p} max={spec.max} required={spec.required} hint={spec.hint} rows={spec.rows} className="jr-span-all" />
    case 'select':
      return <Select label={spec.label} value={(value as string) ?? spec.options[0].value} options={spec.options} hint={spec.hint} path={p}
        onChange={(v) => onChange(typeof spec.options[0].value === 'number' ? Number(v) : v)} />
    case 'check':
      return <Check label={spec.label} checked={!!value} onChange={(v) => onChange(v || undefined)} hint={spec.hint} />
    case 'media':
      return <div className="jr-span-all"><MediaField label={spec.label} value={value as Media} onChange={onChange} path={p} caption={spec.caption} required={spec.required} /></div>
    case 'medialist':
      return <div className="jr-span-all"><MediaListField label={spec.label} value={value as Media[]} onChange={onChange} path={p} min={spec.min} max={spec.max} /></div>
    case 'strings':
      return <div className="jr-span-all"><Strings spec={spec} value={(value as string[]) ?? []} onChange={onChange} path={p} /></div>
    case 'objects':
      return <div className="jr-span-all"><Objects spec={spec} value={(value as Record<string, unknown>[]) ?? []} onChange={onChange} path={p} /></div>
    case 'quiz':
      return <div className="jr-span-all"><Quiz value={(value as QuizQ[]) ?? []} onChange={onChange} path={p} min={spec.min} max={spec.max} /></div>
  }
}

function ListIssues({ path }: { path: string }) {
  const { errors } = useIssues(path)
  return <>{errors.map((e, i) => <p key={i} className="jr-field-error">{e.message}</p>)}</>
}

function ItemTools({ i, n, onMove, onRemove, min, label }: { i: number; n: number; onMove: (d: number) => void; onRemove: () => void; min: number; label: string }) {
  return (
    <div className="jr-row jr-repeat-tools" role="group" aria-label={`${label} ${i + 1} actions`}>
      <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={i === 0} onClick={() => onMove(-1)} aria-label={`Move ${label.toLowerCase()} ${i + 1} up`}>↑</button>
      <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={i === n - 1} onClick={() => onMove(1)} aria-label={`Move ${label.toLowerCase()} ${i + 1} down`}>↓</button>
      <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={n <= min} onClick={onRemove}>Remove</button>
    </div>
  )
}

function Strings({ spec, value, onChange, path }: { spec: Extract<Spec, { kind: 'strings' }>; value: string[]; onChange: (v: unknown) => void; path: string }) {
  return (
    <fieldset className="jr-repeat">
      <legend>{spec.label} <span className="jr-hint">({spec.min}–{spec.max})</span></legend>
      <ListIssues path={path} />
      {value.map((s, i) => (
        <div key={i} className="jr-repeat-item jr-repeat-item--inline">
          <TextArea label={`${spec.itemLabel} ${i + 1}`} value={s} rows={2} max={spec.itemMax} path={`${path}[${i}]`} required hint={spec.rich ? RICH : undefined}
            onChange={(v) => onChange(value.map((x, j) => (j === i ? v : x)))} />
          <ItemTools i={i} n={value.length} min={spec.min} label={spec.itemLabel} onMove={(d) => onChange(move(value, i, d))} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={value.length >= spec.max} onClick={() => onChange([...value, ''])}>Add {spec.itemLabel.toLowerCase()}</button>
    </fieldset>
  )
}

function Objects({ spec, value, onChange, path }: { spec: Extract<Spec, { kind: 'objects' }>; value: Record<string, unknown>[]; onChange: (v: unknown) => void; path: string }) {
  return (
    <fieldset className="jr-repeat">
      <legend>{spec.label} <span className="jr-hint">({spec.min}–{spec.max})</span></legend>
      <ListIssues path={path} />
      {value.map((item, i) => (
        <div key={i} className="jr-repeat-item">
          <p className="jr-repeat-title">{spec.itemLabel} {i + 1}</p>
          <div className="jr-desk-grid2">
            {spec.fields.map((f) => (
              <FieldFor key={f.key} spec={f} value={item[f.key]} path={`${path}[${i}]`}
                onChange={(v) => onChange(value.map((x, j) => (j === i ? { ...x, [f.key]: v } : x)))} />
            ))}
          </div>
          <ItemTools i={i} n={value.length} min={spec.min} label={spec.itemLabel} onMove={(d) => onChange(move(value, i, d))} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={value.length >= spec.max} onClick={() => onChange([...value, { ...spec.template }])}>Add {spec.itemLabel.toLowerCase()}</button>
    </fieldset>
  )
}

type QuizQ = { prompt: string; options: string[]; answer: number; explanation: string }

function Quiz({ value, onChange, path, min, max }: { value: QuizQ[]; onChange: (v: unknown) => void; path: string; min: number; max: number }) {
  const set = (i: number, patch: Partial<QuizQ>) => onChange(value.map((q, j) => (j === i ? { ...q, ...patch } : q)))
  return (
    <fieldset className="jr-repeat">
      <legend>Questions <span className="jr-hint">({min}–{max})</span></legend>
      <ListIssues path={path} />
      {value.map((q, i) => {
        const p = `${path}[${i}]`
        return (
          <div key={i} className="jr-repeat-item">
            <p className="jr-repeat-title">Question {i + 1}</p>
            <TextInput label="Question" value={q.prompt} max={300} required path={`${p}.prompt`} onChange={(v) => set(i, { prompt: v })} />
            <fieldset className="jr-repeat jr-repeat--nested">
              <legend>Answer options (2–6)</legend>
              <ListIssues path={`${p}.options`} />
              {q.options.map((o, k) => (
                <div key={k} className="jr-repeat-item--inline jr-quiz-option">
                  <TextInput label={`Option ${k + 1}`} value={o} max={200} required path={`${p}.options[${k}]`} onChange={(v) => set(i, { options: q.options.map((x, m) => (m === k ? v : x)) })} />
                  <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={q.options.length <= 2}
                    onClick={() => set(i, { options: q.options.filter((_, m) => m !== k), answer: q.answer === k ? 0 : q.answer > k ? q.answer - 1 : q.answer })}>Remove</button>
                </div>
              ))}
              <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={q.options.length >= 6} onClick={() => set(i, { options: [...q.options, ''] })}>Add option</button>
            </fieldset>
            <Select label="Correct answer" value={q.answer} path={`${p}.answer`} onChange={(v) => set(i, { answer: Number(v) })}
              options={q.options.map((o, k) => ({ value: k, label: `Option ${k + 1}${o ? `: ${o.slice(0, 40)}` : ''}` }))} />
            <TextArea label="Explanation (shown after answering)" value={q.explanation} max={1000} required rows={2} path={`${p}.explanation`} hint={RICH} onChange={(v) => set(i, { explanation: v })} />
            <ItemTools i={i} n={value.length} min={min} label="Question" onMove={(d) => onChange(move(value, i, d))} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
          </div>
        )
      })}
      <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={value.length >= max}
        onClick={() => onChange([...value, { prompt: '', options: ['', ''], answer: 0, explanation: '' }])}>Add question</button>
    </fieldset>
  )
}

/** The article body: an ordered list of blocks with add, move, duplicate, collapse and remove. */
export function BlockList({ blocks, onChange, max }: { blocks: Block[]; onChange: (b: Block[]) => void; max: number }) {
  const [adding, setAdding] = useState('paragraph')
  const [open, setOpen] = useState<Record<number, boolean>>({})
  const { errors } = useIssues('$.blocks')
  const types = Object.keys(contract.blocks).filter((t) => BLOCK_SPECS[t])
  const setBlock = (i: number, b: Block) => onChange(blocks.map((x, j) => (j === i ? b : x)))
  const isOpen = (i: number) => open[i] ?? blocks.length <= 6
  return (
    <div className="jr-blocks">
      {errors.map((e, i) => <p key={i} className="jr-field-error">{e.message}</p>)}
      {blocks.length === 0 && <p className="jr-muted">No content yet. Add a paragraph to begin.</p>}
      <ol className="jr-block-list">
        {blocks.map((b, i) => {
          const spec = BLOCK_SPECS[b.type]
          const p = `$.blocks[${i}]`
          return (
            <li key={i} className="jr-block-card">
              <BlockHead i={i} n={blocks.length} block={b} label={spec?.label ?? b.type} open={isOpen(i)} path={p}
                onToggle={() => setOpen({ ...open, [i]: !isOpen(i) })}
                onMove={(d) => { onChange(move(blocks, i, d)); setOpen({}) }}
                onDuplicate={() => { onChange([...blocks.slice(0, i + 1), JSON.parse(JSON.stringify(b)), ...blocks.slice(i + 1)]); setOpen({}) }}
                onRemove={() => { if (window.confirm(`Remove this ${spec?.label.toLowerCase() ?? 'block'}?`)) { onChange(blocks.filter((_, j) => j !== i)); setOpen({}) } }} />
              {isOpen(i) && spec && (
                <div className="jr-block-body">
                  {spec.hint && <p className="jr-hint">{spec.hint}</p>}
                  <div className="jr-desk-grid2">
                    {spec.fields.map((f) => <FieldFor key={f.key} spec={f} value={b[f.key]} path={p} onChange={(v) => setBlock(i, { ...b, [f.key]: v })} />)}
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <div className="jr-row jr-block-add">
        <label className="jr-sr-only" htmlFor="jr-add-block">Block type to add</label>
        <select id="jr-add-block" className="jr-input jr-input--inline" value={adding} onChange={(e) => setAdding(e.target.value)}>
          {types.map((t) => <option key={t} value={t}>{BLOCK_SPECS[t].label}{(contract.blocks as Record<string, { interactive?: boolean }>)[t]?.interactive ? ' (interactive)' : ''}</option>)}
        </select>
        <button type="button" className="jr-btn jr-btn--primary jr-btn--sm" disabled={blocks.length >= max}
          onClick={() => { onChange([...blocks, JSON.parse(JSON.stringify(BLOCK_SPECS[adding].template))]); setOpen({ ...open, [blocks.length]: true }) }}>
          Add block
        </button>
        <span className="jr-hint">{blocks.length}/{max} blocks</span>
      </div>
    </div>
  )
}

function BlockHead({ i, n, block, label, open, path, onToggle, onMove, onDuplicate, onRemove }: {
  i: number; n: number; block: Block; label: string; open: boolean; path: string
  onToggle: () => void; onMove: (d: number) => void; onDuplicate: () => void; onRemove: () => void
}) {
  const { errors } = useIssues(path, true)
  return (
    <div className="jr-block-head">
      <button type="button" className="jr-block-toggle" aria-expanded={open} onClick={onToggle}>
        <span className="jr-block-num">{i + 1}</span>
        <strong>{label}</strong>
        <span className="jr-muted jr-small">{blockSummary(block)}</span>
        {errors.length > 0 && <span className="jr-desk-chip jr-desk-chip--warn">{errors.length} to fix</span>}
      </button>
      <div className="jr-row" role="group" aria-label={`Block ${i + 1} actions`}>
        <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={i === 0} onClick={() => onMove(-1)} aria-label={`Move block ${i + 1} up`}>↑</button>
        <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={i === n - 1} onClick={() => onMove(1)} aria-label={`Move block ${i + 1} down`}>↓</button>
        <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={onDuplicate}>Duplicate</button>
        <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={onRemove}>Remove</button>
      </div>
    </div>
  )
}
