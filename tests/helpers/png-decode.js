// Tests-only: a small, independent PNG decoder (8-bit RGB/RGBA and 1-8 bit palette) used to prove that what
// our PNG writer produces decodes to exactly the pixels that went in. Uses node:zlib, not our own code.
import { inflateSync } from 'node:zlib'
import { crc32 as zlibCrc } from 'node:zlib'

export async function decodePng(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (!signature.every((v, i) => bytes[i] === v)) throw new Error('not a PNG')
  let at = 8
  let header = null
  let palette = []
  let alphas = []
  const idat = []
  const chunks = []
  while (at < bytes.length) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const data = bytes.subarray(at + 8, at + 8 + length)
    const stored = view.getUint32(at + 8 + length)
    const actual = zlibCrc(bytes.subarray(at + 4, at + 8 + length)) >>> 0
    if (stored !== actual) throw new Error(`bad CRC in ${type}`)
    chunks.push(type)
    if (type === 'IHDR') header = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), depth: data[8], colourType: data[9], interlace: data[12] }
    if (type === 'PLTE') for (let i = 0; i < length; i += 3) palette.push([data[i], data[i + 1], data[i + 2]])
    if (type === 'tRNS') alphas = [...data]
    if (type === 'IDAT') idat.push(data)
    at += 12 + length
  }
  const { width, height, depth, colourType } = header
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : 1
  const bitsPerPixel = channels * depth
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8)
  const bpp = Math.max(1, bitsPerPixel >> 3)
  const raw = inflateSync(Buffer.concat(idat.map((c) => Buffer.from(c))))
  if (raw.length !== height * (rowBytes + 1)) throw new Error(`wrong data length ${raw.length}`)
  const rows = []
  let prev = new Uint8Array(rowBytes)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowBytes + 1)]
    const line = Uint8Array.from(raw.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1)))
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? line[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      let add = 0
      if (filter === 1) add = a
      else if (filter === 2) add = b
      else if (filter === 3) add = (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (filter > 4) throw new Error('bad filter')
      line[i] = (line[i] + add) & 255
    }
    rows.push(line)
    prev = line
  }
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (colourType === 6) rgba.set(rows[y].subarray(x * 4, x * 4 + 4), o)
      else if (colourType === 2) rgba.set([...rows[y].subarray(x * 3, x * 3 + 3), 255], o)
      else {
        const perByte = 8 / depth
        const byte = rows[y][(x / perByte) | 0]
        const index = depth === 8 ? byte : (byte >> (8 - depth * ((x % perByte) + 1))) & ((1 << depth) - 1)
        rgba.set([...palette[index], alphas[index] ?? 255], o)
      }
    }
  }
  return { width, height, depth, colourType, chunks, rgba, paletteSize: palette.length }
}
