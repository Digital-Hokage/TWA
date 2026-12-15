// Shared helpers for the TWA test suites.
import QRCode from 'qrcode'
import jsQR from 'jsqr'
import { PNG } from 'pngjs'

/** Decode the first QR code in a PNG buffer. Returns the decoded text or null. */
export function decodeQrPng(buffer) {
  const png = PNG.sync.read(buffer)
  const res = jsQR(new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length), png.width, png.height)
  return res ? res.data : null
}

/** Render a UPI URI with the same library and options the donate page uses, then decode it. */
export async function roundTripQr(uri, { ecc = 'M', margin = 4, dark = '#000000', light = '#FFFFFF' } = {}) {
  const png = await QRCode.toBuffer(uri, { errorCorrectionLevel: ecc, margin, width: 600, color: { dark, light } })
  return decodeQrPng(png)
}

/** Parse upi://pay?... without URLSearchParams' "+" handling, keeping values exactly. */
export function parseUpi(uri) {
  const m = /^upi:\/\/pay\?(.*)$/.exec(uri)
  if (!m) return null
  const out = {}
  for (const pair of m[1].split('&')) {
    const i = pair.indexOf('=')
    out[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1))
  }
  return out
}
