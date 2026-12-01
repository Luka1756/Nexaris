// A small GIF encoder for single images. Browsers cannot write GIF, and this site never labels a
// file as GIF unless it really is one, so the converter encodes GIF itself.
//
// The result is a still image: one frame, a palette of at most 256 colours, and transparency that is
// either fully on or fully off (a GIF limitation). Pixels with alpha below 128 become transparent.
// Images with more colours than fit are reduced with median cut; there is no dithering, so smooth
// gradients and photos can show banding.
//
// MEMORY. The image is never held as one big pixel buffer here. Pixels are read in bands of about
// BAND_PIXELS pixels, twice:
//   pass 1  collects what the palette needs (exact colours, or a 32,768-bin colour histogram),
//   pass 2  maps each band to palette indices and feeds a streaming LZW encoder.
// So, on top of whatever the caller keeps (the canvas itself), the encoder needs memory for one band
// (about BAND_PIXELS * 5 bytes), the colour histogram (128 KB) and the compressed output, which is
// the size of the GIF being written. It does not grow with the pixel count except through that output.
// Because the work is split into bands, the async version can report progress, yield to the page and
// stop promptly when cancelled.

import { ToolError, throwIfAborted } from '../../utils/errors.js'

const MAX_SIDE = 65535

/** Roughly how many pixels are read and processed at a time. */
export const BAND_PIXELS = 1 << 20

export const bandRowsFor = (width) => Math.max(1, Math.floor(BAND_PIXELS / width))

// ── Colour reduction ─────────────────────────────────────

export const to8 = (value5) => (value5 << 3) | (value5 >> 2)
export const binOf = (data, i) => ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3)

export function medianCut(histogram, limit) {
  const bins = []
  for (let key = 0; key < histogram.length; key++) if (histogram[key] > 0) bins.push(key)
  const channel = (key, axis) => (key >> (10 - axis * 5)) & 31 // axis 0 = red, 1 = green, 2 = blue
  const makeBox = (list) => {
    const low = [31, 31, 31]
    const high = [0, 0, 0]
    for (const key of list) {
      for (let axis = 0; axis < 3; axis++) {
        const value = channel(key, axis)
        if (value < low[axis]) low[axis] = value
        if (value > high[axis]) high[axis] = value
      }
    }
    const ranges = high.map((top, axis) => top - low[axis])
    return { list, axis: ranges.indexOf(Math.max(...ranges)), range: Math.max(...ranges) }
  }

  const boxes = [makeBox(bins)]
  while (boxes.length < limit) {
    let pick = -1
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].list.length > 1 && (pick < 0 || boxes[i].range > boxes[pick].range)) pick = i
    }
    if (pick < 0) break
    const { list, axis } = boxes[pick]
    const sorted = list.slice().sort((a, b) => channel(a, axis) - channel(b, axis))
    const total = sorted.reduce((sum, key) => sum + histogram[key], 0)
    let running = 0
    let cut = 1
    for (let i = 0; i < sorted.length - 1; i++) {
      running += histogram[sorted[i]]
      cut = i + 1
      if (running >= total / 2) break
    }
    boxes.splice(pick, 1, makeBox(sorted.slice(0, cut)), makeBox(sorted.slice(cut)))
  }

  const palette = []
  const lookup = new Uint16Array(histogram.length)
  boxes.forEach((box, index) => {
    let weight = 0
    const sum = [0, 0, 0]
    for (const key of box.list) {
      const count = histogram[key]
      weight += count
      for (let axis = 0; axis < 3; axis++) sum[axis] += to8(channel(key, axis)) * count
      lookup[key] = index
    }
    palette.push(sum.map((total) => Math.round(total / weight)))
  })
  return { palette, lookup }
}

// ── LZW (streaming) ──────────────────────────────────────

class ByteSink {
  constructor(size) {
    this.bytes = new Uint8Array(Math.max(1024, size))
    this.length = 0
  }

  push(value) {
    if (this.length === this.bytes.length) {
      const bigger = new Uint8Array(this.bytes.length * 2)
      bigger.set(this.bytes)
      this.bytes = bigger
    }
    this.bytes[this.length++] = value
  }

  result() {
    return this.bytes.subarray(0, this.length)
  }
}

/** Feed it bands of palette indices with push(); finish() returns the compressed bytes. */
class LzwEncoder {
  constructor(minCodeSize) {
    this.minCodeSize = minCodeSize
    this.clear = 1 << minCodeSize
    this.end = this.clear + 1
    this.sink = new ByteSink(1 << 16)
    this.codeSize = minCodeSize + 1
    this.nextCode = this.end + 1
    this.dictionary = new Map()
    this.buffer = 0
    this.bits = 0
    this.prefix = -1
    this.emit(this.clear)
  }

  emit(code) {
    this.buffer |= code << this.bits
    this.bits += this.codeSize
    while (this.bits >= 8) {
      this.sink.push(this.buffer & 255)
      this.buffer >>>= 8
      this.bits -= 8
    }
  }

  push(indices) {
    for (let i = 0; i < indices.length; i++) {
      const symbol = indices[i]
      if (this.prefix < 0) {
        this.prefix = symbol
        continue
      }
      const key = (this.prefix << 8) | symbol
      const found = this.dictionary.get(key)
      if (found !== undefined) {
        this.prefix = found
        continue
      }
      this.emit(this.prefix)
      this.dictionary.set(key, this.nextCode++)
      if (this.nextCode > 1 << this.codeSize && this.codeSize < 12) this.codeSize++
      if (this.nextCode === 4096) {
        this.emit(this.clear)
        this.dictionary = new Map()
        this.nextCode = this.end + 1
        this.codeSize = this.minCodeSize + 1
      }
      this.prefix = symbol
    }
  }

  finish() {
    if (this.prefix >= 0) this.emit(this.prefix)
    this.emit(this.end)
    if (this.bits > 0) this.sink.push(this.buffer & 255)
    return this.sink.result()
  }
}

// ── The encoder, as a generator that pauses after every band ──

function* encodingSteps({ width, height, readRows, bandRows }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new ToolError('This image has no size, so it cannot be turned into a GIF.')
  }
  if (width > MAX_SIDE || height > MAX_SIDE) {
    throw new ToolError(`GIF images can be at most ${MAX_SIDE.toLocaleString('en-US')} pixels wide or high.`)
  }
  const rowsPerBand = bandRows ?? bandRowsFor(width)
  const bands = Math.ceil(height / rowsPerBand)
  const bandAt = (index) => {
    const y = index * rowsPerBand
    const rows = Math.min(rowsPerBand, height - y)
    return { rows, data: readRows(y, rows), count: width * rows }
  }

  // Pass 1: transparency, exact colours (while there are at most 256) and a colour histogram.
  let hasTransparent = false
  let partialAlpha = false
  let exact = new Map()
  const histogram = new Uint32Array(32768)
  for (let band = 0; band < bands; band++) {
    const { data, count } = bandAt(band)
    for (let i = 0; i < count; i++) {
      const p = i * 4
      const alpha = data[p + 3]
      if (alpha < 255 && alpha > 0) partialAlpha = true
      if (alpha < 128) {
        hasTransparent = true
        continue
      }
      histogram[binOf(data, p)]++
      if (exact !== null) {
        const key = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2]
        if (!exact.has(key)) {
          exact.set(key, exact.size)
          if (exact.size > 256) exact = null // too many colours to keep exactly
        }
      }
    }
    yield (band + 1) / (2 * bands)
  }

  const limit = hasTransparent ? 255 : 256
  const keepExact = exact !== null && exact.size <= limit
  let palette
  let lookup = null
  if (keepExact) {
    palette = []
    for (const key of exact.keys()) palette.push([(key >> 16) & 255, (key >> 8) & 255, key & 255])
  } else {
    const cut = medianCut(histogram, limit)
    palette = cut.palette
    lookup = cut.lookup
    exact = null
  }
  let transparentIndex = null
  if (hasTransparent) {
    transparentIndex = palette.length
    palette.push([0, 0, 0])
  }
  let tableBits = 1
  while (1 << tableBits < palette.length) tableBits++
  const minCodeSize = Math.max(2, tableBits)

  // Pass 2: map each band to palette indices and compress it straight away.
  const lzw = new LzwEncoder(minCodeSize)
  for (let band = 0; band < bands; band++) {
    const { data, count } = bandAt(band)
    const indices = new Uint8Array(count)
    let lastKey = -1
    let lastIndex = 0
    for (let i = 0; i < count; i++) {
      const p = i * 4
      if (data[p + 3] < 128) {
        indices[i] = transparentIndex
      } else if (keepExact) {
        const key = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2]
        if (key !== lastKey) {
          lastKey = key
          lastIndex = exact.get(key)
        }
        indices[i] = lastIndex
      } else {
        indices[i] = lookup[binOf(data, p)]
      }
    }
    lzw.push(indices)
    yield 0.5 + (band + 1) / (2 * bands)
  }
  const compressed = lzw.finish()

  // File layout.
  const tableSize = 1 << tableBits
  const out = new ByteSink(compressed.length + 800)
  const word = (value) => {
    out.push(value & 255)
    out.push(value >> 8)
  }
  for (const char of 'GIF89a') out.push(char.charCodeAt(0))
  word(width)
  word(height)
  out.push(0x80 | 0x70 | (tableBits - 1)) // global colour table, 8 bits of colour resolution
  out.push(0) // background colour index
  out.push(0) // pixel aspect ratio
  for (let i = 0; i < tableSize; i++) {
    const [r, g, b] = palette[i] ?? [0, 0, 0]
    out.push(r)
    out.push(g)
    out.push(b)
  }
  if (transparentIndex !== null) {
    out.push(0x21)
    out.push(0xf9)
    out.push(4)
    out.push(0x01) // transparent colour flag
    word(0)
    out.push(transparentIndex)
    out.push(0)
  }
  out.push(0x2c)
  word(0)
  word(0)
  word(width)
  word(height)
  out.push(0) // no local colour table, not interlaced
  out.push(minCodeSize)
  for (let offset = 0; offset < compressed.length; offset += 255) {
    const size = Math.min(255, compressed.length - offset)
    out.push(size)
    for (let i = 0; i < size; i++) out.push(compressed[offset + i])
  }
  out.push(0)
  out.push(0x3b)

  return { bytes: out.result(), reducedColours: !keepExact, partialAlpha, hasTransparency: transparentIndex !== null }
}

/**
 * Encodes RGBA pixels held in memory as a GIF. `data` is the Uint8ClampedArray from ImageData
 * (width * height * 4 bytes). Returns { bytes, reducedColours, partialAlpha, hasTransparency }.
 * `bandRows` overrides how many rows are processed at a time (the output does not depend on it).
 */
export function encodeGif({ width, height, data, bandRows }) {
  const steps = encodingSteps({
    width,
    height,
    bandRows,
    readRows: (y, rows) => data.subarray(y * width * 4, (y + rows) * width * 4),
  })
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/**
 * Encodes an image read band by band, so the whole image is never copied into one buffer.
 *   readRows(y, rows)  returns the RGBA bytes of that band (called twice for every band)
 *   signal             an AbortSignal; the encode stops at the next band when it is aborted
 *   pause              optional async function awaited after each band (let the page repaint)
 *   onProgress(0..1)   called after each band
 */
export async function encodeGifBanded({ width, height, readRows, bandRows, signal, pause, onProgress }) {
  const steps = encodingSteps({ width, height, readRows, bandRows })
  for (;;) {
    throwIfAborted(signal)
    const step = steps.next()
    if (step.done) return step.value
    onProgress?.(step.value)
    await pause?.()
  }
}
