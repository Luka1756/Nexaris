// A PNG writer that makes smaller files than the browser's own canvas encoder, without changing pixels
// (unless the caller asks for colour reduction, which is a separate, labelled step).
//
// The browser's canvas.toBlob('image/png') always writes 8-bit RGBA with a quick, unoptimised compression. Three
// things make a PNG smaller, and this module does all three from the pixels it is given:
//   1. A smaller pixel format. An image with at most 256 different colours is written as an indexed (palette)
//      PNG, with 1, 2, 4 or 8 bits per pixel; an opaque image drops the alpha channel. Both are exact.
//   2. Row filters. Each row is filtered with whichever of PNG's five filters gives the smallest sum of
//      absolute differences, which usually compresses far better (photos and gradients especially).
//   3. Compression by the browser's own deflate (CompressionStream), so there is no dependency.
//
// Optional lossy step: `reduceTo` (2-256) quantises an image that has more colours than that to a palette of
// that size with the same median-cut used for GIF (no dithering, so gradients can band). It is skipped for images
// with soft transparency, which a palette would damage.
//
// Memory: pixels are read in bands (see gif.js), filtered and handed to the compressor straight away. Beyond
// the surface itself the work holds about one band, the previous row and the compressed output.
//
// What it cannot do: it only knows the pixels the browser decoded. Colour profiles, text and EXIF are not kept,
// 16-bit images become 8-bit, and a partially transparent pixel can differ by a rounding step from the original
// file (the canvas stores colour premultiplied by alpha). CompressionStream also cannot be told a level, so
// the compression is the browser's default, not the maximum a dedicated optimiser would reach.

import { throwIfAborted } from '../../utils/errors.js'
import { crc32 } from '../../utils/zip.js'
import { BAND_PIXELS, binOf, medianCut } from './gif.js'

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
const MAX_PALETTE = 256

/** A zlib stream for PNG's IDAT data, or null when this browser has no CompressionStream. */
export function defaultDeflate() {
  return typeof CompressionStream === 'undefined' ? null : new CompressionStream('deflate')
}

const be32 = (value) => Uint8Array.of(value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255)
const ascii = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0))

async function chunk(type, data) {
  const name = ascii(type)
  const crc = await crc32(new Blob([name, data]))
  return [be32(data.length), name, data, be32(crc)]
}

// ── Row filters ──────────────────────────────────────────

/** Writes the filtered row (with its filter byte first) that has the smallest sum of absolute differences. */
function filterRow(raw, prev, bpp, scratch, target, targetOffset) {
  const n = raw.length
  let best = 0
  let bestSum = Infinity
  for (let f = 0; f < 5; f++) {
    const out = scratch[f]
    let sum = 0
    if (f === 0) {
      for (let i = 0; i < n; i++) {
        const v = raw[i]
        out[i] = v
        sum += v < 128 ? v : 256 - v
      }
    } else if (f === 1) {
      for (let i = 0; i < n; i++) {
        const v = (raw[i] - (i >= bpp ? raw[i - bpp] : 0)) & 255
        out[i] = v
        sum += v < 128 ? v : 256 - v
      }
    } else if (f === 2) {
      for (let i = 0; i < n; i++) {
        const v = (raw[i] - prev[i]) & 255
        out[i] = v
        sum += v < 128 ? v : 256 - v
      }
    } else if (f === 3) {
      for (let i = 0; i < n; i++) {
        const a = i >= bpp ? raw[i - bpp] : 0
        const v = (raw[i] - ((a + prev[i]) >> 1)) & 255
        out[i] = v
        sum += v < 128 ? v : 256 - v
      }
    } else {
      for (let i = 0; i < n; i++) {
        const a = i >= bpp ? raw[i - bpp] : 0
        const b = prev[i]
        const c = i >= bpp ? prev[i - bpp] : 0
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        const predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
        const v = (raw[i] - predictor) & 255
        out[i] = v
        sum += v < 128 ? v : 256 - v
      }
    }
    if (sum < bestSum) {
      bestSum = sum
      best = f
    }
  }
  target[targetOffset] = best
  target.set(scratch[best], targetOffset + 1)
}

// ── Analysis ─────────────────────────────────────────────

/**
 * First pass over the pixels: does it have transparency, soft transparency, and how many exact colours
 * (up to 256)? Also fills a colour histogram when a lossy reduction might be wanted.
 */
function analyse({ width, height, readRows, bandRows, wantHistogram, signal, pause, onProgress }) {
  return (async () => {
    const colours = new Set()
    let overflow = false
    let transparent = false
    let partial = false
    const histogram = wantHistogram ? new Uint32Array(1 << 15) : null
    for (let y = 0; y < height; y += bandRows) {
      throwIfAborted(signal)
      const rows = Math.min(bandRows, height - y)
      const data = readRows(y, rows)
      const end = width * rows * 4
      for (let i = 0; i < end; i += 4) {
        const alpha = data[i + 3]
        if (alpha !== 255) {
          transparent = true
          if (alpha !== 0) partial = true
        }
        if (!overflow) {
          colours.add(((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | alpha) >>> 0)
          if (colours.size > MAX_PALETTE) overflow = true
        }
        if (histogram && alpha === 255) histogram[binOf(data, i)]++
      }
      onProgress?.(Math.min(1, (y + rows) / height))
      await pause?.()
    }
    return { colours, overflow, transparent, partial, histogram }
  })()
}

/** Chooses how pixels will be stored: { type: 'indexed'|'rgb'|'rgba', palette?, depth, map } */
function chooseLayout(info, reduceTo) {
  const exact = !info.overflow
  if (exact) {
    // Opaque first would put alpha entries last; PNG wants transparent entries first so tRNS can be short.
    const entries = [...info.colours].map((key) => [key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, key & 255])
    const order = entries.map((_, i) => i).sort((a, b) => (entries[a][3] === 255) - (entries[b][3] === 255) || a - b)
    const palette = order.map((i) => entries[i])
    const lookup = new Map([...info.colours].map((key, i) => [key, order.indexOf(i)]))
    return { type: 'indexed', palette, lookup, exact: true, depth: depthFor(palette.length) }
  }
  if (reduceTo >= 2 && reduceTo < info.colours.size + 1 && !info.partial && info.histogram) {
    const transparentEntry = info.transparent ? 1 : 0
    const { palette: rgb, lookup } = medianCut(info.histogram, Math.max(1, reduceTo - transparentEntry))
    const palette = [...(transparentEntry ? [[0, 0, 0, 0]] : []), ...rgb.map(([r, g, b]) => [r, g, b, 255])]
    return { type: 'indexed', palette, quantised: { lookup, offset: transparentEntry }, exact: false, depth: depthFor(palette.length) }
  }
  return { type: info.transparent ? 'rgba' : 'rgb', exact: true }
}

const depthFor = (count) => (count <= 2 ? 1 : count <= 4 ? 2 : count <= 16 ? 4 : 8)

// ── The encoder ──────────────────────────────────────────

/**
 * options: { width, height, readRows(y, rows) -> RGBA bytes, reduceTo (0 = lossless only), signal, pause, onProgress,
 *            createDeflate (default: the browser's CompressionStream) }
 * Returns { blob (image/png), layout: 'indexed'|'rgb'|'rgba', colours (palette size, indexed only),
 *           reduced (colours were reduced), reduceSkipped: null | 'soft-transparency' }.
 * Throws Error('PNG optimisation is not available') if the browser has no deflate; the caller then falls back.
 */
export async function encodePngOptimised({ width, height, readRows, reduceTo = 0, signal, pause, onProgress, createDeflate = defaultDeflate }) {
  const stream = createDeflate()
  if (!stream) throw new Error('PNG optimisation is not available')
  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()
  const output = []
  let outputBytes = 0
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      output.push(value)
      outputBytes += value.length
    }
  })()
  reading.catch(() => {})

  try {
    const bandRows = Math.max(1, Math.floor(BAND_PIXELS / width))
    const info = await analyse({
      width, height, readRows, bandRows, wantHistogram: reduceTo >= 2, signal, pause,
      onProgress: (f) => onProgress?.(f * 0.3),
    })
    const layout = chooseLayout(info, reduceTo)
    const reduceSkipped = reduceTo >= 2 && info.overflow && info.partial ? 'soft-transparency' : null

    const bitsPerPixel = layout.type === 'indexed' ? layout.depth : layout.type === 'rgb' ? 24 : 32
    const rowBytes = Math.ceil((width * bitsPerPixel) / 8)
    const bpp = Math.max(1, bitsPerPixel >> 3) // filter distance in bytes
    const scratch = Array.from({ length: 5 }, () => new Uint8Array(rowBytes))
    let prev = new Uint8Array(rowBytes)
    let raw = new Uint8Array(rowBytes)
    const adaptive = layout.type !== 'indexed' // palette images are conventionally left unfiltered

    for (let y = 0; y < height; y += bandRows) {
      throwIfAborted(signal)
      const rows = Math.min(bandRows, height - y)
      const data = readRows(y, rows)
      const band = new Uint8Array(rows * (rowBytes + 1)) // a new buffer each band: the compressor may keep it
      for (let r = 0; r < rows; r++) {
        const base = r * width * 4
        if (layout.type === 'rgba') {
          raw.set(data.subarray(base, base + width * 4))
        } else if (layout.type === 'rgb') {
          for (let x = 0, o = 0; x < width; x++, o += 3) {
            raw[o] = data[base + x * 4]
            raw[o + 1] = data[base + x * 4 + 1]
            raw[o + 2] = data[base + x * 4 + 2]
          }
        } else {
          raw.fill(0)
          let lastKey = -1
          let index = 0
          for (let x = 0; x < width; x++) {
            const i = base + x * 4
            if (layout.exact) {
              const key = ((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]) >>> 0
              if (key !== lastKey) {
                index = layout.lookup.get(key)
                lastKey = key
              }
            } else {
              index = data[i + 3] === 0 ? 0 : layout.quantised.lookup[binOf(data, i)] + layout.quantised.offset
            }
            if (layout.depth === 8) raw[x] = index
            else {
              const perByte = 8 / layout.depth
              raw[(x / perByte) | 0] |= index << (8 - layout.depth * ((x % perByte) + 1))
            }
          }
        }
        const offset = r * (rowBytes + 1)
        if (adaptive) filterRow(raw, prev, bpp, scratch, band, offset)
        else {
          band[offset] = 0
          band.set(raw, offset + 1)
        }
        ;[prev, raw] = [raw, prev]
      }
      await writer.write(band)
      onProgress?.(0.3 + 0.65 * Math.min(1, (y + rows) / height))
      await pause?.()
    }
    throwIfAborted(signal)
    await writer.close()
    await reading

    const idat = new Uint8Array(outputBytes)
    let at = 0
    for (const part of output) {
      idat.set(part, at)
      at += part.length
    }
    output.length = 0

    const colourType = layout.type === 'indexed' ? 3 : layout.type === 'rgb' ? 2 : 6
    const ihdr = new Uint8Array(13)
    ihdr.set(be32(width), 0)
    ihdr.set(be32(height), 4)
    ihdr[8] = layout.type === 'indexed' ? layout.depth : 8
    ihdr[9] = colourType
    const parts = [SIGNATURE, ...(await chunk('IHDR', ihdr))]
    if (layout.type === 'indexed') {
      parts.push(...(await chunk('PLTE', Uint8Array.from(layout.palette.flatMap(([r, g, b]) => [r, g, b])))))
      const alphas = layout.palette.map((entry) => entry[3])
      let last = alphas.length
      while (last > 0 && alphas[last - 1] === 255) last--
      if (last > 0) parts.push(...(await chunk('tRNS', Uint8Array.from(alphas.slice(0, last)))))
    }
    parts.push(...(await chunk('IDAT', idat)), ...(await chunk('IEND', new Uint8Array(0))))
    onProgress?.(1)
    return {
      blob: new Blob(parts, { type: 'image/png' }),
      layout: layout.type,
      colours: layout.type === 'indexed' ? layout.palette.length : null,
      reduced: layout.type === 'indexed' && !layout.exact,
      reduceSkipped,
    }
  } catch (error) {
    await writer.abort(error).catch(() => {})
    reader.cancel().catch(() => {})
    await reading.catch(() => {})
    throw error
  }
}
