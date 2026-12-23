'use client'

import { useCallback, useEffect, useState } from 'react'
import { describe } from './api'
import type { Media, Upload } from './types'
import { Alert, Check, Dialog, Select, TextInput, bytes, copyText, relative, useDesk, useIssues, type Notice } from './ui'

/** A thumbnail for site-relative or approved-host images (never for arbitrary URLs). */
function Thumb({ src, alt }: { src: string; alt?: string }) {
  const ok = /^\/[^/]/.test(src) || /^https:\/\//.test(src)
  if (!ok) return <span className="jr-thumb jr-thumb--empty" aria-hidden="true" />
  return <img className="jr-thumb" src={src} alt={alt ?? ''} loading="lazy" decoding="async" />
}

/** Upload one or more files; resolves with what was stored. */
function useUpload() {
  const { api, caps } = useDesk()
  return useCallback(async (files: FileList | File[]) => {
    const done: Upload[] = []
    const failed: string[] = []
    const max = caps.uploads ? caps.uploads.max_bytes : 0
    for (const f of Array.from(files)) {
      if (max && f.size > max) { failed.push(`${f.name}: larger than ${bytes(max)}. Resize it first.`); continue }
      try {
        const r = await api<{ upload: Upload }>(`/media?filename=${encodeURIComponent(f.name)}`, { method: 'POST', body: f, contentType: f.type || 'application/octet-stream' })
        done.push(r.upload)
      } catch (e) {
        failed.push(`${f.name}: ${describe(e)}`)
      }
    }
    return { done, failed }
  }, [api, caps.uploads])
}

function Library({ onPick, compact }: { onPick?: (u: Upload) => void; compact?: boolean }) {
  const { api, caps, can, site } = useDesk()
  const upload = useUpload()
  const [items, setItems] = useState<Upload[] | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const enabled = !!caps.uploads && can('media.read')

  const load = useCallback(async () => {
    if (!enabled) return
    try { setItems((await api<{ uploads: Upload[] }>('/media')).uploads) } catch (e) { setNotice({ kind: 'error', text: describe(e) }) }
  }, [api, enabled])
  useEffect(() => { load() }, [load])

  if (!caps.uploads) {
    return <p className="jr-muted">Uploads are not enabled on this site. Use an image path under {caps.media.site_paths.join(', ')}{caps.media.approved_hosts.length ? ` or an https URL on ${caps.media.approved_hosts.join(', ')}` : ''}.</p>
  }
  return (
    <div className="jr-media">
      {can('media.upload') && (
        <div className="jr-media-upload">
          <label className="jr-btn jr-btn--primary jr-btn--sm jr-file">
            {busy ? 'Uploading…' : 'Upload images'}
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} className="jr-sr-only"
              onChange={async (e) => {
                const files = e.target.files
                if (!files?.length) return
                setBusy(true)
                setNotice(null)
                const r = await upload(files)
                e.target.value = ''
                setBusy(false)
                setNotice(r.failed.length ? { kind: 'error', text: r.failed.join(' · ') } : { kind: 'ok', text: `${r.done.length} image${r.done.length === 1 ? '' : 's'} uploaded. Location and camera details were removed.` })
                await load()
                if (onPick && r.done.length === 1) onPick(r.done[0])
              }} />
          </label>
          <span className="jr-hint">JPEG, PNG or WebP up to {bytes(caps.uploads.max_bytes)}. Use only photos you have consent to publish; write alt text where the image is used.</span>
        </div>
      )}
      <Alert notice={notice} onClose={() => setNotice(null)} />
      {items === null ? <p className="jr-muted">Loading…</p> : items.length === 0 ? <p className="jr-muted">No uploads yet.</p> : (
        <ul className={`jr-media-grid${compact ? ' jr-media-grid--compact' : ''}`}>
          {items.map((u) => (
            <li key={u.src} className="jr-media-item">
              <Thumb src={u.src} />
              <div className="jr-media-meta">
                <span className="jr-media-name" title={u.original_name}>{u.original_name}</span>
                <span className="jr-small jr-muted">{u.width}×{u.height} · {bytes(u.bytes)} · {relative(u.uploaded_at)}</span>
                {!compact && <code className="jr-small">{u.src}</code>}
              </div>
              <div className="jr-row">
                {onPick
                  ? <button type="button" className="jr-btn jr-btn--primary jr-btn--sm" onClick={() => onPick(u)}>Use this image</button>
                  : <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={async () => setNotice((await copyText(u.src)) ? { kind: 'ok', text: `Copied ${u.src}` } : { kind: 'warn', text: u.src })}>Copy path</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!compact && <p className="jr-hint">Uploaded files are served from {site.config.origin}. Alt text is written in each article that uses the image.</p>}
    </div>
  )
}

/** The Media page. */
export function MediaPage() {
  return (
    <div>
      <h2 tabIndex={-1} className="jr-desk-view-title">Media library</h2>
      <Library />
    </div>
  )
}

/**
 * An image in an article: path + alt text (required unless decorative) + optional caption,
 * credit and focal point, with a library picker.
 */
export function MediaField({ label, value, onChange, path, caption = true, required = false }: {
  label: string
  value: Media | null | undefined
  onChange: (m: Media | null) => void
  path: string
  caption?: boolean
  required?: boolean
}) {
  const [picking, setPicking] = useState(false)
  const m = value ?? null
  const set = (patch: Partial<Media>) => onChange({ ...(m ?? { src: '' }), ...patch })
  const { errors } = useIssues(path, true)
  return (
    <fieldset className={`jr-mediafield${errors.length ? ' jr-mediafield--invalid' : ''}`}>
      <legend>{label}{required && <span className="jr-req" aria-hidden="true"> *</span>}</legend>
      <div className="jr-mediafield-row">
        {m?.src ? <Thumb src={m.src} alt="" /> : <span className="jr-thumb jr-thumb--empty" aria-hidden="true" />}
        <div className="jr-mediafield-fields">
          <TextInput label="Image path or URL" value={m?.src} path={`${path}.src`} required={required}
            hint="A site path such as /journal-media/uploads/… or /images/…, or an https URL on an approved host."
            onChange={(v) => (v === '' && !m?.alt && !m?.caption ? onChange(null) : set({ src: v }))} />
          <div className="jr-row">
            <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={() => setPicking(true)}>Choose or upload…</button>
            {m && <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" onClick={() => onChange(null)}>Remove image</button>}
          </div>
        </div>
      </div>
      {m && (
        <div className="jr-desk-grid2">
          {!m.decorative && (
            <TextInput label="Alt text (describe what the photo shows)" value={m.alt} path={`${path}.alt`} max={300} required className="jr-span-all"
              hint="What would someone who cannot see the photo need to know? Name people only with their consent." onChange={(v) => set({ alt: v })} />
          )}
          <Check label="Decorative only (no alt text needed)" checked={!!m.decorative} onChange={(v) => set({ decorative: v || undefined, ...(v ? { alt: undefined } : {}) })} />
          {caption && <TextInput label="Caption" value={m.caption} path={`${path}.caption`} max={300} onChange={(v) => set({ caption: v })} />}
          <TextInput label="Credit" value={m.credit} path={`${path}.credit`} max={120} onChange={(v) => set({ credit: v })} />
          <Select label="Keep in frame when cropped" value={m.focal ?? ''} onChange={(v) => set({ focal: (v || undefined) as Media['focal'] })}
            options={[{ value: '', label: 'Centre (default)' }, { value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }]} />
        </div>
      )}
      <Dialog open={picking} title="Choose an image" onClose={() => setPicking(false)} wide>
        <Library compact onPick={(u) => { set({ src: u.src }); setPicking(false) }} />
      </Dialog>
    </fieldset>
  )
}

/** A list of images (galleries). */
export function MediaListField({ label, value, onChange, path, min, max }: { label: string; value: Media[] | undefined; onChange: (v: Media[]) => void; path: string; min: number; max: number }) {
  const list = value ?? []
  const { errors } = useIssues(path)
  return (
    <div className="jr-medialist">
      <p className="jr-medialist-label"><strong>{label}</strong> <span className="jr-hint">{min}–{max} images</span></p>
      {errors.map((e, i) => <p key={i} className="jr-field-error">{e.message}</p>)}
      {list.map((m, i) => (
        <div key={i} className="jr-repeat-item">
          <MediaField label={`Image ${i + 1}`} value={m} path={`${path}[${i}]`} onChange={(v) => onChange(v ? list.map((x, j) => (j === i ? v : x)) : list.filter((_, j) => j !== i))} />
          <div className="jr-row">
            <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={i === 0} onClick={() => onChange(move(list, i, -1))}>Move up</button>
            <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={i === list.length - 1} onClick={() => onChange(move(list, i, 1))}>Move down</button>
          </div>
        </div>
      ))}
      <button type="button" className="jr-btn jr-btn--outline jr-btn--sm" disabled={list.length >= max} onClick={() => onChange([...list, { src: '', alt: '' }])}>Add image</button>
    </div>
  )
}

export function move<T>(list: T[], i: number, d: number): T[] {
  const j = i + d
  if (j < 0 || j >= list.length) return list
  const out = list.slice()
  ;[out[i], out[j]] = [out[j], out[i]]
  return out
}
