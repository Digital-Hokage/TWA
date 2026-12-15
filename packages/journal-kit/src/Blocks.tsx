'use client'

/* eslint-disable @next/next/no-img-element -- images are served as-is from the site's media folders */
import { useEffect, useId, useRef, useState } from 'react'
import type { Block, MediaRef } from './types'
import { Inline, safeHref } from './inline'
import { Icon } from './icons'
import { useJournalSite } from './context'

/* ───────────── Static blocks ───────────── */

function Figure({ image, className }: { image: MediaRef; className?: string }) {
  return (
    <figure className={`jr-figure ${className ?? ''}`}>
      <img
        src={image.src}
        alt={image.decorative ? '' : image.alt}
        loading="lazy"
        decoding="async"
        style={{ objectPosition: image.focal === 'top' ? '50% 20%' : image.focal === 'bottom' ? '50% 80%' : '50% 50%' }}
      />
      {(image.caption || image.credit) && (
        <figcaption>
          {image.caption}
          {image.credit && <span className="jr-credit">{image.caption ? ' · ' : ''}{image.credit}</span>}
        </figcaption>
      )}
    </figure>
  )
}

function Quote({ b }: { b: Extract<Block, { type: 'quote' }> }) {
  return (
    <figure className={`jr-quote jr-quote--${b.style ?? 'pull'}`}>
      <blockquote>
        <p>{b.text}</p>
      </blockquote>
      {(b.attribution || b.role) && (
        <figcaption>
          {b.attribution && <span className="jr-quote-name">{b.attribution}</span>}
          {b.role && <span className="jr-quote-role">{b.role}</span>}
        </figcaption>
      )}
    </figure>
  )
}

function Callout({ b }: { b: Extract<Block, { type: 'callout' }> }) {
  const tone = b.tone ?? 'info'
  const icon = tone === 'warning' ? 'shield' : tone === 'success' ? 'check-circle' : tone === 'note' ? 'file-text' : 'info'
  return (
    <aside className={`jr-callout jr-callout--${tone}`} aria-label={b.title ?? (tone === 'warning' ? 'Important' : 'Note')}>
      <span className="jr-callout-icon" aria-hidden="true"><Icon name={icon} size={20} /></span>
      <div>
        {b.title && <p className="jr-callout-title">{b.title}</p>}
        <p><Inline text={b.text} /></p>
      </div>
    </aside>
  )
}

function Highlights({ b }: { b: Extract<Block, { type: 'highlights' }> }) {
  return (
    <section className="jr-highlights" aria-label={b.title ?? 'Highlights'}>
      {b.title && <p className="jr-block-title">{b.title}</p>}
      <ul>
        {b.items.map((it, i) => (
          <li key={i}>
            <span className="jr-highlight-value">{it.value}</span>
            <span className="jr-highlight-label">{it.label}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Timeline({ b }: { b: Extract<Block, { type: 'timeline' }> }) {
  return (
    <section className="jr-timeline" aria-label={b.title ?? 'Timeline'}>
      {b.title && <p className="jr-block-title">{b.title}</p>}
      <ol>
        {b.items.map((it, i) => (
          <li key={i}>
            <span className="jr-timeline-dot" aria-hidden="true" />
            <p className="jr-timeline-time">{it.time}</p>
            <h3 className="jr-timeline-title">{it.title}</h3>
            {it.text && <p><Inline text={it.text} /></p>}
            {it.image && <Figure image={it.image} className="jr-timeline-figure" />}
          </li>
        ))}
      </ol>
    </section>
  )
}

function Cta({ b }: { b: Extract<Block, { type: 'cta' }> }) {
  const site = useJournalSite()
  const href = safeHref(b.href)
  return (
    <aside className="jr-cta" aria-label={b.title}>
      <p className="jr-cta-title">{b.title}</p>
      {b.text && <p className="jr-cta-text"><Inline text={b.text} /></p>}
      {href && (
        <a className="jr-btn jr-btn--primary" href={href} rel={site.isExternal(href) ? 'noopener noreferrer' : undefined}>
          {b.label} <Icon name="arrow-right" size={16} />
        </a>
      )}
    </aside>
  )
}

/* ───────────── Interactive blocks ───────────── */

function Faq({ b }: { b: Extract<Block, { type: 'faq' }> }) {
  const [open, setOpen] = useState<Set<number>>(new Set())
  const base = useId()
  const toggle = (i: number) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })
  return (
    <section className="jr-faq" aria-label={b.title ?? 'Frequently asked questions'}>
      {b.title && <p className="jr-block-title">{b.title}</p>}
      <ul>
        {b.items.map((it, i) => {
          const isOpen = open.has(i)
          const panel = `${base}-faq-${i}`
          return (
            <li key={i} className={isOpen ? 'is-open' : undefined}>
              <h3 className="jr-faq-q">
                <button type="button" aria-expanded={isOpen} aria-controls={panel} onClick={() => toggle(i)}>
                  <span>{it.question}</span>
                  <span className="jr-chevron" aria-hidden="true"><Icon name="chevron-down" size={18} /></span>
                </button>
              </h3>
              <div id={panel} role="region" aria-label={it.question} hidden={!isOpen} className="jr-faq-a">
                <p><Inline text={it.answer} /></p>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Checklist({ b, storageKey }: { b: Extract<Block, { type: 'checklist' }>; storageKey: string }) {
  const [done, setDone] = useState<boolean[]>(() => b.items.map(() => false))
  const base = useId()
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
      if (Array.isArray(saved) && saved.length === b.items.length) setDone(saved.map(Boolean))
    } catch {
      /* storage unavailable */
    }
  }, [storageKey, b.items.length])
  const update = (next: boolean[]) => {
    setDone(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      /* storage unavailable */
    }
  }
  const count = done.filter(Boolean).length
  return (
    <section className="jr-checklist" aria-label={b.title ?? 'Checklist'}>
      <div className="jr-checklist-head">
        {b.title && <p className="jr-block-title">{b.title}</p>}
        <p className="jr-checklist-progress" aria-live="polite">
          {count} of {b.items.length} done
        </p>
      </div>
      <ul>
        {b.items.map((it, i) => (
          <li key={i} className={done[i] ? 'is-done' : undefined}>
            <input
              id={`${base}-c${i}`}
              type="checkbox"
              checked={done[i]}
              onChange={(e) => update(done.map((d, j) => (j === i ? e.target.checked : d)))}
              aria-describedby={it.note ? `${base}-n${i}` : undefined}
            />
            <label htmlFor={`${base}-c${i}`}>
              <span><Inline text={it.text} /></span>
              {it.note && <span id={`${base}-n${i}`} className="jr-checklist-note"><Inline text={it.note} /></span>}
            </label>
          </li>
        ))}
      </ul>
      {count > 0 && (
        <button type="button" className="jr-link-button" onClick={() => update(b.items.map(() => false))}>
          Clear checklist
        </button>
      )}
    </section>
  )
}

function QuizQuestion({ q, index, total }: { q: Extract<Block, { type: 'quiz' }>['questions'][number]; index: number; total: number }) {
  const [choice, setChoice] = useState<number | null>(null)
  const [checked, setChecked] = useState(false)
  const name = useId()
  const correct = checked && choice === q.answer
  return (
    <fieldset className={`jr-quiz-q ${checked ? (correct ? 'is-correct' : 'is-wrong') : ''}`}>
      <legend>
        <span className="jr-quiz-count">Question {index + 1} of {total}</span>
        {q.prompt}
      </legend>
      <div className="jr-quiz-options">
        {q.options.map((opt, i) => {
          const state = checked ? (i === q.answer ? 'is-answer' : i === choice ? 'is-chosen-wrong' : '') : ''
          return (
            <label key={i} className={`jr-quiz-option ${state}`}>
              <input
                type="radio"
                name={name}
                value={i}
                checked={choice === i}
                disabled={checked}
                onChange={() => setChoice(i)}
              />
              <span>{opt}</span>
              {checked && i === q.answer && <span className="jr-quiz-tag">Correct answer</span>}
            </label>
          )
        })}
      </div>
      <div className="jr-quiz-actions">
        {!checked ? (
          <button type="button" className="jr-btn jr-btn--primary jr-btn--sm" disabled={choice === null} onClick={() => setChecked(true)}>
            Check answer
          </button>
        ) : (
          <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={() => { setChecked(false); setChoice(null) }}>
            Try again
          </button>
        )}
      </div>
      <div aria-live="polite">
        {checked && (
          <div className="jr-quiz-explanation">
            <p className="jr-quiz-verdict">{correct ? 'Correct.' : 'Not quite.'}</p>
            <p><Inline text={q.explanation} /></p>
          </div>
        )}
      </div>
    </fieldset>
  )
}

function Quiz({ b }: { b: Extract<Block, { type: 'quiz' }> }) {
  return (
    <section className="jr-quiz" aria-label={b.title ?? 'Quick quiz'}>
      <p className="jr-block-title">{b.title ?? 'Check your understanding'}</p>
      {b.questions.map((q, i) => (
        <QuizQuestion key={i} q={q} index={i} total={b.questions.length} />
      ))}
    </section>
  )
}

function Gallery({ b }: { b: Extract<Block, { type: 'gallery' }> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  const [index, setIndex] = useState(0)
  const count = b.images.length
  const open = (i: number, el: HTMLButtonElement) => {
    opener.current = el
    setIndex(i)
    dialog.current?.showModal()
  }
  const close = () => dialog.current?.close()
  const step = (d: number) => setIndex((i) => (i + d + count) % count)
  useEffect(() => {
    const el = dialog.current
    if (!el) return
    const onClose = () => opener.current?.focus()
    el.addEventListener('close', onClose)
    return () => el.removeEventListener('close', onClose)
  }, [])
  const current = b.images[index]
  return (
    <section className="jr-gallery" aria-label={b.title ?? 'Photo gallery'}>
      {b.title && <p className="jr-block-title">{b.title}</p>}
      <ul className="jr-gallery-grid">
        {b.images.map((img, i) => (
          <li key={i}>
            <button type="button" onClick={(e) => open(i, e.currentTarget)} aria-label={`Open photo ${i + 1} of ${count}${img.alt ? `: ${img.alt}` : ''}`}>
              <img src={img.src} alt="" loading="lazy" decoding="async" />
            </button>
          </li>
        ))}
      </ul>
      <dialog
        ref={dialog}
        className="jr-lightbox"
        aria-label={b.title ?? 'Photo gallery'}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') step(1)
          if (e.key === 'ArrowLeft') step(-1)
        }}
        onClick={(e) => { if (e.target === dialog.current) close() }}
      >
        <div className="jr-lightbox-inner">
          <figure>
            <img src={current.src} alt={current.decorative ? '' : current.alt} />
            <figcaption aria-live="polite">
              <span className="jr-lightbox-count">
                <span aria-hidden="true">{index + 1} / {count}</span>
                <span className="jr-sr-only">Photo {index + 1} of {count}: </span>
              </span>
              {current.caption ?? current.alt}
              {current.credit && <span className="jr-credit"> · {current.credit}</span>}
            </figcaption>
          </figure>
          <div className="jr-lightbox-controls">
            <button type="button" className="jr-btn jr-btn--light jr-btn--sm" onClick={() => step(-1)} aria-label="Previous photo">‹ Prev</button>
            <button type="button" className="jr-btn jr-btn--light jr-btn--sm" onClick={() => step(1)} aria-label="Next photo">Next ›</button>
            <button type="button" className="jr-btn jr-btn--light jr-btn--sm" onClick={close} aria-label="Close gallery"><Icon name="x" size={16} /> Close</button>
          </div>
        </div>
      </dialog>
    </section>
  )
}

/* ───────────── Renderer ───────────── */

/** Renders validated blocks with trusted components. Unknown types (from a newer schema) are skipped. */
export default function Blocks({ blocks, storageKey }: { blocks: Block[]; storageKey: string }) {
  let firstParagraph = true
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'heading':
            return b.level === 3
              ? <h3 key={i} id={b.id} className="jr-h3">{b.text}</h3>
              : <h2 key={i} id={b.id} className="jr-h2" tabIndex={-1}>{b.text}</h2>
          case 'paragraph': {
            const cls = `jr-p${b.lead ? ' jr-lead' : ''}${firstParagraph ? ' jr-first' : ''}`
            firstParagraph = false
            return <p key={i} className={cls}><Inline text={b.text} /></p>
          }
          case 'quote':
            return <Quote key={i} b={b} />
          case 'image':
            return <Figure key={i} image={b.image} className={`jr-w-${b.width ?? 'content'}`} />
          case 'gallery':
            return <Gallery key={i} b={b} />
          case 'list': {
            const items = b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)
            return b.style === 'number' ? <ol key={i} className="jr-list">{items}</ol> : <ul key={i} className="jr-list">{items}</ul>
          }
          case 'checklist':
            return <Checklist key={i} b={b} storageKey={`${storageKey}:checklist:${i}`} />
          case 'faq':
            return <Faq key={i} b={b} />
          case 'quiz':
            return <Quiz key={i} b={b} />
          case 'callout':
            return <Callout key={i} b={b} />
          case 'timeline':
            return <Timeline key={i} b={b} />
          case 'highlights':
            return <Highlights key={i} b={b} />
          case 'cta':
            return <Cta key={i} b={b} />
          case 'divider':
            return <hr key={i} className="jr-divider" />
          default:
            return null // unknown block types from a newer schema are skipped, never rendered raw
        }
      })}
    </>
  )
}
