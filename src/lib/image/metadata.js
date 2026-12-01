// Finds out whether an image file carries a colour profile or other embedded details (EXIF, text, XMP, IPTC).
// Compressing re-draws the picture, which drops all of these; this lets the result say so only when it is true
// for that file. Only the start of the file is read, and only what the three formats' headers say is checked.

import { sniffBytes } from '../../utils/files.js'

const HEAD_BYTES = 256 * 1024
const text = (bytes, start, end) => String.fromCharCode(...bytes.subarray(start, end))

function inPng(bytes) {
  const found = { profile: false, details: false }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 8
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at)
    const type = text(bytes, at + 4, at + 8)
    if (type === 'IDAT' || type === 'IEND') break
    if (type === 'iCCP') found.profile = true
    if (type === 'eXIf' || type === 'tEXt' || type === 'zTXt' || type === 'iTXt') found.details = true
    at += 12 + length
  }
  return found
}

function inJpeg(bytes) {
  const found = { profile: false, details: false }
  let at = 2
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]
    if (marker === 0xda || marker === 0xd9) break // start of scan: the picture itself begins
    if (marker === 0xff) {
      at++
      continue
    }
    const length = (bytes[at + 2] << 8) | bytes[at + 3]
    const body = text(bytes, at + 4, Math.min(bytes.length, at + 4 + 32))
    if (marker === 0xe1 && (body.startsWith('Exif\0') || body.startsWith('http://ns.adobe.com/xap'))) found.details = true
    if (marker === 0xe2 && body.startsWith('ICC_PROFILE\0')) found.profile = true
    if (marker === 0xed) found.details = true // Photoshop / IPTC
    at += 2 + length
  }
  return found
}

function inWebp(bytes) {
  const found = { profile: false, details: false }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 12
  while (at + 8 <= bytes.length) {
    const type = text(bytes, at, at + 4)
    const length = view.getUint32(at + 4, true)
    if (type === 'ICCP') found.profile = true
    if (type === 'EXIF' || type === 'XMP ') found.details = true
    at += 8 + length + (length & 1)
  }
  return found
}

/** Returns { profile, details } for a PNG, JPEG or WebP file (both false for anything else or on any error). */
export async function detectMetadata(file) {
  try {
    const bytes = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer())
    const type = sniffBytes(bytes)
    if (type === 'png') return inPng(bytes)
    if (type === 'jpeg') return inJpeg(bytes)
    if (type === 'webp') return inWebp(bytes)
  } catch {
    // Unreadable or damaged: report nothing rather than guess.
  }
  return { profile: false, details: false }
}

/** The sentence for a result whose source had embedded data, or null. */
export function metadataNote({ profile, details }) {
  if (profile && details) return 'The colour profile and embedded details (such as EXIF or text) in the original are not copied to the compressed file. The browser may add its own colour profile, so colours can look slightly different in some apps.'
  if (profile) return 'The colour profile in the original is not copied to the compressed file. The browser may add its own, so colours can look slightly different in some apps.'
  if (details) return 'Embedded details in the original (such as EXIF, text or location) are not kept.'
  return null
}
