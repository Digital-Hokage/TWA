'use client'

import { Fragment, type ReactNode } from 'react'
import { useJournalSite } from './context'

/**
 * Renders the tiny inline-formatting subset as React elements:
 *   **bold**   *italic*   [label](https://… | /site-path | #anchor | mailto: | tel:)
 * Everything else, including anything that looks like HTML, is rendered as plain
 * text (React escapes it). Nothing is ever passed to dangerouslySetInnerHTML.
 */

const TOKEN = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^[\]\n]{1,300})\]\(([^()\s]{1,2048})\)/g

export function safeHref(url: string): string | null {
  if (/^#[A-Za-z0-9_-]{1,80}$/.test(url)) return url
  if (/^\/(?!\/)/.test(url) && !url.includes('..')) return url
  if (/^mailto:[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(url)) return url
  if (/^tel:\+?[0-9() -]{3,24}$/.test(url)) return url
  try {
    const u = new URL(url)
    if ((u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !u.username) return u.toString()
  } catch {
    /* not a URL */
  }
  return null
}

function TextWithBreaks({ text }: { text: string }) {
  const lines = text.split('\n')
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {line}
        </Fragment>
      ))}
    </>
  )
}

export function Inline({ text }: { text: string }): ReactNode {
  const site = useJournalSite()
  const out: ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null
  const re = new RegExp(TOKEN.source, 'g')
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(<TextWithBreaks key={`t${last}`} text={text.slice(last, m.index)} />)
    if (m[1] !== undefined) out.push(<strong key={m.index}>{m[1]}</strong>)
    else if (m[2] !== undefined) out.push(<em key={m.index}>{m[2]}</em>)
    else {
      const href = safeHref(m[4])
      if (href) {
        const ext = site.isExternal(href)
        out.push(
          <a key={m.index} href={href} rel={ext ? 'noopener noreferrer' : undefined}>
            {m[3]}
            {ext && <span className="jr-sr-only"> (external site)</span>}
          </a>,
        )
      } else {
        out.push(<Fragment key={m.index}>{m[3]}</Fragment>)
      }
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(<TextWithBreaks key={`t${last}`} text={text.slice(last)} />)
  return <>{out}</>
}

/** Plain text for reading-time estimates, alt text fallbacks, etc. */
export function stripInline(text: string) {
  return text.replace(new RegExp(TOKEN.source, 'g'), (_all, b, i, label) => b ?? i ?? label ?? '')
}
