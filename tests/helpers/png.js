// Tests-only: builds a valid solid-colour PNG, and reads a PNG's size.
import { deflateSync } from 'node:zlib'

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (buffer) => {
  let c = 0xffffffff
  for (const byte of buffer) c = TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

// color: [r, g, b] or [r, g, b, a], or a function (x, y) => [r, g, b] / [r, g, b, a] for patterns.
export function makePng(width, height, color = [14, 116, 144]) {
  const pixel = typeof color === 'function' ? color : () => color
  const hasAlpha = (typeof color === 'function' ? color(0, 0) : color).length === 4
  const bytesPerPixel = hasAlpha ? 4 : 3
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = hasAlpha ? 6 : 2 // RGBA or RGB
  const raw = Buffer.alloc(height * (1 + width * bytesPerPixel))
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * bytesPerPixel)
    for (let x = 0; x < width; x++) {
      const values = pixel(x, y)
      for (let c = 0; c < bytesPerPixel; c++) raw[rowStart + 1 + x * bytesPerPixel + c] = values[c]
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export const pngSize = (buffer) => ({ width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) })

/** A PNG that declares itself animated (an acTL chunk before the image data). */
export function makeApng(width = 2, height = 2) {
  const plain = makePng(width, height)
  const idat = plain.indexOf(Buffer.from('IDAT')) - 4
  const actl = Buffer.alloc(8)
  actl.writeUInt32BE(2, 0) // frames
  return Buffer.concat([plain.subarray(0, idat), chunk('acTL', actl), plain.subarray(idat)])
}
