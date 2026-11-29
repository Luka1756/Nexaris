// Detects animated GIF, WebP and PNG (APNG) files, so the converter can say plainly that only the
// first frame is converted. Files are read in small windows, so a huge file is not loaded into memory.

import { sniffBytes } from '../../utils/files.js'

const WINDOW = 64 * 1024

function createReader(blob) {
  let start = 0
  let buffer = new Uint8Array(0)
  const load = async (offset) => {
    start = Math.floor(offset / WINDOW) * WINDOW
    buffer = new Uint8Array(await blob.slice(start, start + WINDOW).arrayBuffer())
  }
  const byte = async (offset) => {
    if (offset < 0 || offset >= blob.size) return -1
    if (offset < start || offset >= start + buffer.length) await load(offset)
    return buffer[offset - start]
  }
  const text = async (offset, length) => {
    let out = ''
    for (let i = 0; i < length; i++) out += String.fromCharCode(await byte(offset + i))
    return out
  }
  const uint32 = async (offset) => {
    let value = 0
    for (let i = 0; i < 4; i++) value = value * 256 + (await byte(offset + i))
    return value
  }
  return { byte, text, uint32 }
}

// Skips a run of GIF data sub-blocks (length byte, data, ... ending with a zero length). Returns the next offset.
async function skipSubBlocks(reader, offset) {
  let position = offset
  for (;;) {
    const length = await reader.byte(position)
    if (length < 0) return -1
    position += 1 + length
    if (length === 0) return position
  }
}

async function gifIsAnimated(reader) {
  const packed = await reader.byte(10)
  let position = 13 + (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0)
  let frames = 0
  for (;;) {
    const marker = await reader.byte(position)
    if (marker === 0x21) {
      position = await skipSubBlocks(reader, position + 2)
    } else if (marker === 0x2c) {
      frames++
      if (frames >= 2) return true
      const flags = await reader.byte(position + 9)
      position += 10 + (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0) + 1
      position = await skipSubBlocks(reader, position)
    } else {
      return false // trailer, end of file or damaged data
    }
    if (position < 0) return false
  }
}

async function pngIsAnimated(reader) {
  let position = 8
  for (;;) {
    const length = await reader.uint32(position)
    const type = await reader.text(position + 4, 4)
    if (type === 'acTL') return true
    if (type === 'IDAT' || type === 'IEND' || type.length < 4 || type.includes('￿')) return false
    position += 12 + length
  }
}

/**
 * Returns { type, animated } where type is the sniffed format ('gif', 'png', 'webp', ...) or null.
 * Only GIF, WebP and PNG can be reported as animated.
 */
export async function detectAnimation(blob) {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer())
  const type = sniffBytes(head)
  const reader = createReader(blob)
  try {
    if (type === 'gif') return { type, animated: await gifIsAnimated(reader) }
    if (type === 'png') return { type, animated: await pngIsAnimated(reader) }
    if (type === 'webp') {
      const animated = (await reader.text(12, 4)) === 'VP8X' && ((await reader.byte(20)) & 0x02) !== 0
      return { type, animated }
    }
  } catch {
    // Unreadable data is reported by the decoder with a better message.
  }
  return { type, animated: false }
}
