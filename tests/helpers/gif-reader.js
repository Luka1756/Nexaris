// Tests-only GIF decoder (single or multiple frames, LZW). Used to check what our encoder wrote.
function lzwDecode(data, minCodeSize, pixelCount) {
  const clear = 1 << minCodeSize
  const end = clear + 1
  const out = []
  let table = []
  let codeSize = minCodeSize + 1
  let next = end + 1
  let previous = null
  let bitBuffer = 0
  let bitCount = 0
  let position = 0
  const reset = () => {
    table = []
    for (let i = 0; i < clear; i++) table[i] = [i]
    table[clear] = []
    table[end] = []
    codeSize = minCodeSize + 1
    next = end + 1
    previous = null
  }
  reset()
  while (out.length < pixelCount) {
    while (bitCount < codeSize && position < data.length) {
      bitBuffer |= data[position++] << bitCount
      bitCount += 8
    }
    if (bitCount < codeSize) break
    const code = bitBuffer & ((1 << codeSize) - 1)
    bitBuffer >>>= codeSize
    bitCount -= codeSize
    if (code === clear) { reset(); continue }
    if (code === end) break
    let entry
    if (previous === null) entry = table[code]
    else if (code < next) entry = table[code]
    else if (code === next) entry = [...table[previous], table[previous][0]]
    else throw new Error(`bad LZW code ${code}`)
    out.push(...entry)
    if (previous !== null && next < 4096) {
      table[next++] = [...table[previous], entry[0]]
      if (next === 1 << codeSize && codeSize < 12) codeSize++
    }
    previous = code
  }
  return Uint8Array.from(out.slice(0, pixelCount))
}

export function readGif(bytes) {
  const text = (at, n) => String.fromCharCode(...bytes.subarray(at, at + n))
  if (!text(0, 6).startsWith('GIF8')) throw new Error('not a GIF')
  const word = (at) => bytes[at] | (bytes[at + 1] << 8)
  const width = word(6)
  const height = word(8)
  const packed = bytes[10]
  let position = 13
  let palette = []
  if (packed & 0x80) {
    const size = 2 ** ((packed & 7) + 1)
    for (let i = 0; i < size; i++) palette.push([bytes[position + i * 3], bytes[position + i * 3 + 1], bytes[position + i * 3 + 2]])
    position += size * 3
  }
  let transparentIndex = null
  const frames = []
  for (;;) {
    const marker = bytes[position]
    if (marker === 0x3b) break
    if (marker === 0x21) {
      if (bytes[position + 1] === 0xf9 && bytes[position + 3] & 1) transparentIndex = bytes[position + 6]
      position += 2
      while (bytes[position] !== 0) position += 1 + bytes[position]
      position++
    } else if (marker === 0x2c) {
      const fw = word(position + 5)
      const fh = word(position + 7)
      const flags = bytes[position + 9]
      position += 10
      if (flags & 0x80) {
        const size = 2 ** ((flags & 7) + 1)
        palette = []
        for (let i = 0; i < size; i++) palette.push([bytes[position + i * 3], bytes[position + i * 3 + 1], bytes[position + i * 3 + 2]])
        position += size * 3
      }
      const minCodeSize = bytes[position++]
      const chunks = []
      while (bytes[position] !== 0) {
        chunks.push(bytes.subarray(position + 1, position + 1 + bytes[position]))
        position += 1 + bytes[position]
      }
      position++
      const data = Uint8Array.from(chunks.flatMap((c) => [...c]))
      frames.push(lzwDecode(data, minCodeSize, fw * fh))
    } else {
      throw new Error(`unexpected block 0x${marker?.toString(16)} at ${position}`)
    }
  }
  return { width, height, palette, transparentIndex, frames }
}

/** Colour of pixel i as [r, g, b, a] from a decoded single-frame GIF. */
export function pixelAt(gif, i) {
  const index = gif.frames[0][i]
  if (index === gif.transparentIndex) return [0, 0, 0, 0]
  return [...gif.palette[index], 255]
}
