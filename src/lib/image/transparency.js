// Looks for transparent pixels without copying the whole image: the pixels are read in bands.

/**
 * readRows(y, rows) returns RGBA bytes (Uint8ClampedArray) for that band of the image.
 * Returns { transparent, partial }: any pixel with alpha < 255, and any pixel that is neither fully
 * transparent nor fully opaque (such pixels cannot be kept exactly in a GIF).
 * Stops early once the answer is certain. Pass { needPartial: false } to stop at the first transparent pixel.
 */
export function scanTransparency(readRows, width, height, { bandRows = 128, needPartial = true } = {}) {
  let transparent = false
  let partial = false
  for (let y = 0; y < height; y += bandRows) {
    const rows = Math.min(bandRows, height - y)
    const data = readRows(y, rows)
    for (let i = 3; i < width * rows * 4; i += 4) {
      const alpha = data[i]
      if (alpha === 255) continue
      transparent = true
      if (alpha !== 0) partial = true
      if (!needPartial || partial) return { transparent, partial }
    }
  }
  return { transparent, partial }
}
