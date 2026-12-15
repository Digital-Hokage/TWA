'use client'

import { useMemo } from 'react'
import QRCode from 'qrcode'

export type QrPresentation = {
  size: number
  margin: number
  ecc: 'L' | 'M' | 'Q' | 'H'
  dark: string
  light: string
  frame: 'card' | 'plain'
  caption: string
  show_vpa: boolean
}

/**
 * Encodes the server-issued `upi://pay?...` URI exactly as received and draws it as
 * crisp SVG modules. The quiet zone is never smaller than 4 modules and the colours
 * come from the server, which enforces dark-on-light with ≥ 7:1 contrast.
 */
export function qrPath(uri: string, ecc: QrPresentation['ecc']) {
  const qr = QRCode.create(uri, { errorCorrectionLevel: ecc })
  const n = qr.modules.size
  const data = qr.modules.data
  let d = ''
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (data[y * n + x]) d += `M${x},${y}h1v1h-1z`
    }
  }
  return { d, n }
}

export default function UpiQr({ uri, presentation, label }: { uri: string; presentation: QrPresentation; label: string }) {
  const margin = Math.max(4, presentation.margin)
  const { d, n } = useMemo(() => qrPath(uri, presentation.ecc), [uri, presentation.ecc])
  const total = n + margin * 2
  return (
    <svg
      data-testid="upi-qr"
      data-upi-uri={uri}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${total} ${total}`}
      width={presentation.size}
      height={presentation.size}
      shapeRendering="crispEdges"
      style={{ width: '100%', maxWidth: presentation.size, height: 'auto', display: 'block', margin: '0 auto' }}
    >
      <rect width={total} height={total} fill={presentation.light} />
      <path d={d} fill={presentation.dark} transform={`translate(${margin} ${margin})`} />
    </svg>
  )
}

/** PNG of the same QR, for "Save QR" (scan-from-gallery in UPI apps, especially on iPhone). */
export function qrPngDataUrl(uri: string, p: QrPresentation): Promise<string> {
  return QRCode.toDataURL(uri, {
    errorCorrectionLevel: p.ecc,
    margin: Math.max(4, p.margin),
    width: 720,
    color: { dark: p.dark, light: p.light },
  })
}
