// Tests-only: a pretend browser for the image pipeline, plus small helpers shared by the image tests.
import { sniffBytes } from '../../src/utils/files.js'

// Bytes a real encoder would start with, per mime type.
export const HEADERS = {
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0],
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0],
  'image/webp': [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  'image/avif': [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66],
}

/**
 * A pretend browser: records every call in `calls`, decodes to a fixed size, and "encodes" by returning a
 * blob with the right header. `pixels(x, y)` gives the RGBA of the decoded image.
 *
 *   width, height   size of the decoded image
 *   pixels          (x, y) -> [r, g, b, a] for the decoded image (default: one opaque colour)
 *   decodeError     decode() throws this
 *   blobFor         (mime) -> bytes the "encoder" returns
 *   nullBlob        toBlob() returns null (the browser could not encode)
 *   onDecode        called inside decode() (may be async), e.g. to abort mid-way
 *   onRead          (y, rows) called inside every readRows(), e.g. to abort part-way through a GIF
 *   surfaceError    createSurface() throws this
 *
 * Besides `calls` (strings such as 'draw', 'read:0:3', 'release') it keeps `surfaces`, one record per
 * surface created: { width, height, draws: [{ kind, source, region }], released }.
 */
export function fakeEnv({ width = 4, height = 3, pixels = () => [10, 20, 30, 255], decodeError = null, blobFor = null, nullBlob = false, onDecode = null, onRead = null, surfaceError = null } = {}) {
  const calls = []
  const surfaces = []
  const env = {
    calls,
    surfaces,
    async decode(file) {
      calls.push(`decode:${file.name}`)
      await onDecode?.()
      if (decodeError) throw decodeError
      return { width, height, close: () => calls.push('bitmap.close') }
    },
    createSurface(w, h) {
      calls.push(`surface:${w}x${h}`)
      if (surfaceError) throw surfaceError
      const record = { width: w, height: h, draws: [], released: false }
      surfaces.push(record)
      return {
        width: w,
        height: h,
        record,
        drawImage(source, region) {
          calls.push('draw')
          record.draws.push({ kind: 'image', source, region })
        },
        drawSurface(other, region) {
          calls.push('drawSurface')
          record.draws.push({ kind: 'surface', source: other, region })
        },
        fillBehind: (css) => calls.push(`fillBehind:${css}`),
        readRows(y, rows) {
          calls.push(`read:${y}:${rows}`)
          onRead?.(y, rows)
          const data = new Uint8ClampedArray(w * rows * 4)
          for (let r = 0; r < rows; r++) for (let x = 0; x < w; x++) data.set(pixels(x, y + r), (r * w + x) * 4)
          return data
        },
        async toBlob(mime, quality) {
          calls.push(`toBlob:${mime}:${quality}`)
          if (nullBlob) return null
          return new Blob([Uint8Array.from(blobFor ? blobFor(mime) : (HEADERS[mime] ?? [0]))], { type: mime })
        },
        release() {
          calls.push('release')
          record.released = true
        },
      }
    },
    yieldToUI: async () => calls.push('yield'),
  }
  return env
}

export const file = (name, bytes = new Uint8Array([1, 2, 3, 4])) => new File([bytes], name)

export const caps = (over = {}) => ({
  encode: { png: true, jpeg: true, webp: true, avif: true, gif: true, ...over.encode },
  decode: { png: true, jpeg: true, webp: true, avif: true, gif: true, ...over.decode },
})

/** What format a Blob's first bytes say it is. */
export const sniffBlob = async (blob) => sniffBytes(new Uint8Array(await blob.slice(0, 1024).arrayBuffer()))

/** The `read:y:rows` calls recorded by fakeEnv, as [y, rows] pairs. */
export const readsOf = (env) =>
  env.calls.filter((c) => c.startsWith('read:')).map((c) => c.split(':').slice(1).map(Number))
