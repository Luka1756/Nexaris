// A small GIF encoder for single images. Browsers cannot write GIF, and this site never labels a
// file as GIF unless it really is one, so the converter encodes GIF itself.
//
// The result is a still image: one frame, a palette of at most 256 colours, and transparency that is
// either fully on or fully off (a GIF limitation). Pixels with alpha below 128 become transparent.
// Images with more colours than fit are reduced with median cut; there is no dithering, so smooth
// gradients and photos can show banding.

import { ToolError } from '../../utils/errors.js'

const MAX_SIDE = 65535

// ── Colour reduction ─────────────────────────────────────

const to8 = (value5) => (value5 << 3) | (value5 >> 2)

function medianCut(histogram, limit) {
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

function quantise(data, pixelCount) {
  let hasTransparent = false
  let partialAlpha = false
  let exact = new Map()
  for (let i = 0; i < pixelCount; i++) {
    const alpha = data[i * 4 + 3]
    if (alpha < 255 && alpha > 0) partialAlpha = true
    if (alpha < 128) {
      hasTransparent = true
      continue
    }
    if (exact !== null) {
      const key = (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]
      if (!exact.has(key)) {
        exact.set(key, exact.size)
        if (exact.size > 256) exact = null // too many colours to keep exactly
      }
    }
  }
  const limit = hasTransparent ? 255 : 256
  const indices = new Uint8Array(pixelCount)
  let palette
  let reduced = false

  if (exact !== null && exact.size <= limit) {
    palette = []
    for (const key of exact.keys()) palette.push([(key >> 16) & 255, (key >> 8) & 255, key & 255])
    let lastKey = -1
    let lastIndex = 0
    for (let i = 0; i < pixelCount; i++) {
      if (data[i * 4 + 3] < 128) continue // filled in below
      const key = (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]
      if (key !== lastKey) {
        lastKey = key
        lastIndex = exact.get(key)
      }
      indices[i] = lastIndex
    }
  } else {
    reduced = true
    const histogram = new Uint32Array(32768)
    for (let i = 0; i < pixelCount; i++) {
      if (data[i * 4 + 3] < 128) continue
      histogram[((data[i * 4] >> 3) << 10) | ((data[i * 4 + 1] >> 3) << 5) | (data[i * 4 + 2] >> 3)]++
    }
    const cut = medianCut(histogram, limit)
    palette = cut.palette
    for (let i = 0; i < pixelCount; i++) {
      if (data[i * 4 + 3] < 128) continue
      indices[i] = cut.lookup[((data[i * 4] >> 3) << 10) | ((data[i * 4 + 1] >> 3) << 5) | (data[i * 4 + 2] >> 3)]
    }
  }

  let transparentIndex = null
  if (hasTransparent) {
    transparentIndex = palette.length
    palette.push([0, 0, 0])
    for (let i = 0; i < pixelCount; i++) if (data[i * 4 + 3] < 128) indices[i] = transparentIndex
  }
  return { palette, indices, transparentIndex, reduced, partialAlpha }
}

// ── LZW ──────────────────────────────────────────────────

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

function lzwEncode(indices, minCodeSize) {
  const clear = 1 << minCodeSize
  const end = clear + 1
  const sink = new ByteSink(indices.length >> 2)
  let codeSize = minCodeSize + 1
  let nextCode = end + 1
  let dictionary = new Map()
  let buffer = 0
  let bits = 0

  const emit = (code) => {
    buffer |= code << bits
    bits += codeSize
    while (bits >= 8) {
      sink.push(buffer & 255)
      buffer >>>= 8
      bits -= 8
    }
  }

  emit(clear)
  let prefix = indices[0]
  for (let i = 1; i < indices.length; i++) {
    const symbol = indices[i]
    const key = (prefix << 8) | symbol
    const found = dictionary.get(key)
    if (found !== undefined) {
      prefix = found
      continue
    }
    emit(prefix)
    dictionary.set(key, nextCode++)
    if (nextCode > 1 << codeSize && codeSize < 12) codeSize++
    if (nextCode === 4096) {
      emit(clear)
      dictionary = new Map()
      nextCode = end + 1
      codeSize = minCodeSize + 1
    }
    prefix = symbol
  }
  emit(prefix)
  emit(end)
  if (bits > 0) sink.push(buffer & 255)
  return sink.result()
}

// ── File layout ──────────────────────────────────────────

/**
 * Encodes RGBA pixels as a GIF. `data` is the Uint8ClampedArray from ImageData (width * height * 4 bytes).
 * Returns { bytes, reducedColours, partialAlpha, hasTransparency }.
 */
export function encodeGif({ width, height, data }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new ToolError('This image has no size, so it cannot be turned into a GIF.')
  }
  if (width > MAX_SIDE || height > MAX_SIDE) {
    throw new ToolError(`GIF images can be at most ${MAX_SIDE.toLocaleString('en-US')} pixels wide or high.`)
  }
  const { palette, indices, transparentIndex, reduced, partialAlpha } = quantise(data, width * height)

  let tableBits = 1
  while (1 << tableBits < palette.length) tableBits++
  const tableSize = 1 << tableBits
  const minCodeSize = Math.max(2, tableBits)
  const lzw = lzwEncode(indices, minCodeSize)

  const out = new ByteSink(lzw.length + 800)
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
  for (let offset = 0; offset < lzw.length; offset += 255) {
    const size = Math.min(255, lzw.length - offset)
    out.push(size)
    for (let i = 0; i < size; i++) out.push(lzw[offset + i])
  }
  out.push(0)
  out.push(0x3b)

  return {
    bytes: out.result(),
    reducedColours: reduced,
    partialAlpha,
    hasTransparency: transparentIndex !== null,
  }
}
