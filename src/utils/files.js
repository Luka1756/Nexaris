// File validation for uploads. Pure functions: no DOM, so they are unit tested directly.
//
// Validation has two stages:
//   1. validateFiles()      synchronous checks on name, type (extension or MIME), size, count, duplicates.
//   2. checkFileContents()  reads the first bytes and rejects files whose content is clearly a
//                           different, known type than the name claims (a PDF renamed to .png).
//
// Neither stage proves a file is well-formed. Tools must still handle files that fail to decode.
//
// There is deliberately no default size or count limit. A tool sets one only where there is a real
// technical reason; files over LARGE_FILE_BYTES just get a warning.

import { IMAGE_TYPES, getImageType } from '../lib/image/formats.js'

export const LARGE_FILE_BYTES = 100 * 1024 * 1024

/**
 * An `accept` rule: { extensions: ['png', 'jpg'], mimeTypes: ['image/png', 'image/*'], label: 'PNG or JPG images' }
 * A file is accepted if its extension OR its MIME type matches (browsers often report no MIME type).
 * Without any extensions or MIME types, every file is accepted.
 */

// Image types (their extensions, names and brands) come from src/lib/image/formats.js, so the formats
// are described once. The types below are the non-image ones this module can also recognise.
const OTHER_TYPES = [
  { id: 'pdf', typeName: 'PDF', inputExtensions: ['pdf'] },
  { id: 'wav', typeName: 'WAV', inputExtensions: ['wav'] },
  { id: 'mp3', typeName: 'MP3', inputExtensions: ['mp3'] },
  { id: 'ogg', typeName: 'Ogg', inputExtensions: ['ogg', 'oga', 'opus'] },
  { id: 'flac', typeName: 'FLAC', inputExtensions: ['flac'] },
  { id: 'mp4', typeName: 'MP4/M4A', inputExtensions: ['mp4', 'm4a', 'm4v'] },
  { id: 'webm', typeName: 'WebM', inputExtensions: ['webm'] },
]

const KNOWN_TYPES = [...IMAGE_TYPES, ...OTHER_TYPES]

const TYPE_BY_EXTENSION = Object.fromEntries(
  KNOWN_TYPES.flatMap((type) => type.inputExtensions.map((extension) => [extension, type.id])),
)

const TYPE_NAMES = Object.fromEntries(KNOWN_TYPES.map((type) => [type.id, type.typeName]))

// ISO media brands that identify MP4/M4A. Image brands (AVIF, HEIC) are listed in formats.js.
const MP4_BRANDS = new Set(['isom', 'iso2', 'mp41', 'mp42', 'm4a ', 'm4v ', 'avc1', 'dash'])
const AVIF_BRANDS = new Set(getImageType('avif').brands)
const HEIC_BRANDS = new Set(getImageType('heic').brands)
const HEIF_GENERIC_BRANDS = new Set(getImageType('heic').genericBrands)

export function getExtension(name) {
  const lastSegment = String(name).split(/[\\/]/).pop()
  const dot = lastSegment.lastIndexOf('.')
  return dot <= 0 || dot === lastSegment.length - 1 ? '' : lastSegment.slice(dot + 1).toLowerCase()
}

const normaliseExtension = (extension) => extension.replace(/^\./, '').toLowerCase()

function matchesMimeType(mimeType, pattern) {
  const type = mimeType.toLowerCase()
  const wanted = pattern.toLowerCase()
  return wanted.endsWith('/*') ? type.startsWith(wanted.slice(0, -1)) : type === wanted
}

export function isAcceptedType(file, accept = {}) {
  const extensions = (accept.extensions ?? []).map(normaliseExtension)
  const mimeTypes = accept.mimeTypes ?? []
  if (extensions.length === 0 && mimeTypes.length === 0) return true
  if (extensions.includes(getExtension(file.name))) return true
  return Boolean(file.type) && mimeTypes.some((pattern) => matchesMimeType(file.type, pattern))
}

/** Value for <input type="file" accept="...">. */
export function acceptAttribute(accept = {}) {
  return [
    ...(accept.extensions ?? []).map((extension) => `.${normaliseExtension(extension)}`),
    ...(accept.mimeTypes ?? []),
  ].join(',')
}

/** Human-readable list of accepted types, e.g. "PNG, JPG or WebP images". */
export function describeAccept(accept = {}) {
  if (accept.label) return accept.label
  const extensions = (accept.extensions ?? []).map((extension) => normaliseExtension(extension).toUpperCase())
  return extensions.length > 0 ? extensions.join(', ') : 'any file'
}

export const isLargeFile = (file) => file.size >= LARGE_FILE_BYTES

const sameFile = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified

/**
 * Splits incoming files into accepted and rejected.
 *
 * rules: { accept, multiple = true, maxFileSize = null (bytes), maxFiles = null }
 * existing: files already in the list (used for duplicates and the file-count limit).
 *
 * Returns { accepted, rejected } where each rejected entry is { file, kind, message }.
 * kind: 'empty' | 'type' | 'size' | 'duplicate' | 'count'. Messages are full sentences.
 * When `multiple` is false at most one file is accepted, and it replaces any existing file.
 */
export function validateFiles(incoming, rules = {}, existing = []) {
  const { accept, multiple = true, maxFileSize = null, maxFiles = null } = rules
  const accepted = []
  const rejected = []
  const reject = (file, kind, message) => rejected.push({ file, kind, message })
  const alreadyThere = multiple ? existing : []

  for (const file of incoming) {
    if (file.size === 0) {
      reject(file, 'empty', `“${file.name}” is empty (0 bytes).`)
    } else if (!isAcceptedType(file, accept)) {
      reject(file, 'type', `“${file.name}” is not a supported file type. Accepted: ${describeAccept(accept)}.`)
    } else if (maxFileSize !== null && file.size > maxFileSize) {
      reject(file, 'size', `“${file.name}” is ${formatLimit(file.size)}, over the ${formatLimit(maxFileSize)} limit for this tool.`)
    } else if ([...alreadyThere, ...accepted].some((other) => sameFile(other, file))) {
      reject(file, 'duplicate', `“${file.name}” is already added.`)
    } else if (!multiple && accepted.length === 1) {
      reject(file, 'count', `Only one file can be used at a time, so “${file.name}” was skipped.`)
    } else if (multiple && maxFiles !== null && alreadyThere.length + accepted.length >= maxFiles) {
      reject(file, 'count', `“${file.name}” was skipped: this tool accepts at most ${maxFiles} files at once.`)
    } else {
      accepted.push(file)
    }
  }
  return { accepted, rejected }
}

// Kept local so this module has no dependencies; mirrors formatBytes for messages.
function formatLimit(bytes) {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`
}

// ── Content sniffing ────────────────────────────────────────────────

const startsWith = (bytes, signature, offset = 0) =>
  signature.every((byte, index) => bytes[offset + index] === byte)

const ascii = (bytes, start, end) => String.fromCharCode(...bytes.subarray(start, end))

/** The compatible brands listed in an ISO media "ftyp" box (as far as the bytes we have reach). */
function compatibleBrands(bytes) {
  const size = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0
  const end = Math.min(size >= 16 ? size : 16, bytes.length)
  const brands = []
  for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(ascii(bytes, offset, offset + 4))
  return brands
}

/** Identifies a file from its first bytes: 'png', 'jpeg', 'pdf'... or null when unknown. */
export function sniffBytes(bytes) {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'gif'
  if (ascii(bytes, 0, 4) === 'RIFF') {
    const form = ascii(bytes, 8, 12)
    if (form === 'WEBP') return 'webp'
    if (form === 'WAVE') return 'wav'
    return null
  }
  // EBML header: WebM, and Matroska, which shares it. The video tool reads the real container later.
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm'
  if (ascii(bytes, 0, 4) === 'OggS') return 'ogg'
  if (ascii(bytes, 0, 4) === 'fLaC') return 'flac'
  if (ascii(bytes, 0, 3) === 'ID3') return 'mp3'
  // MPEG audio frame sync (11 set bits) with a valid layer. Layer 00 is AAC, which is not identified.
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && ((bytes[1] >> 1) & 3) !== 0) return 'mp3'
  if (ascii(bytes, 4, 8) === 'ftyp') {
    const brand = ascii(bytes, 8, 12)
    if (AVIF_BRANDS.has(brand)) return 'avif'
    if (HEIC_BRANDS.has(brand)) return 'heic'
    // mif1/msf1 are generic HEIF brands. HEIC files use them, and so do some AVIF files, which
    // then list "avif" among their compatible brands. Look there before deciding.
    if (HEIF_GENERIC_BRANDS.has(brand)) return compatibleBrands(bytes).some((b) => AVIF_BRANDS.has(b)) ? 'avif' : 'heic'
    return MP4_BRANDS.has(brand) ? 'mp4' : null
  }
  if (ascii(bytes, 0, 2) === 'BM' && startsWith(bytes, [0, 0, 0, 0], 6)) return 'bmp'
  // The PDF spec allows junk before the header, within the first 1024 bytes.
  if (ascii(bytes, 0, bytes.length).includes('%PDF-')) return 'pdf'
  const text = new TextDecoder().decode(bytes).replace(/^﻿/, '')
  if (/<svg[\s>]/i.test(text)) return 'svg'
  return null
}

export async function sniffFileType(file) {
  const bytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  return sniffBytes(bytes)
}

/**
 * Stage two: rejects files whose content is a known type that the tool does not accept.
 * Only applies when the accept rule names at least one type we can identify, and only rejects when the
 * content is positively identified as something else. Unidentified content is allowed through.
 * Returns { accepted, rejected } like validateFiles (kind: 'content').
 */
export async function checkFileContents(files, accept = {}) {
  const acceptedTypes = new Set(
    (accept.extensions ?? []).map((extension) => TYPE_BY_EXTENSION[normaliseExtension(extension)]).filter(Boolean),
  )
  if (acceptedTypes.size === 0) return { accepted: [...files], rejected: [] }

  const accepted = []
  const rejected = []
  for (const file of files) {
    let sniffed = null
    try {
      sniffed = await sniffFileType(file)
    } catch {
      // Unreadable here means unreadable later; let the tool report it with its own message.
    }
    if (sniffed && !acceptedTypes.has(sniffed)) {
      rejected.push({
        file,
        kind: 'content',
        message: `“${file.name}” looks like a ${TYPE_NAMES[sniffed]} file, which this tool does not accept. Accepted: ${describeAccept(accept)}.`,
      })
    } else {
      accepted.push(file)
    }
  }
  return { accepted, rejected }
}
