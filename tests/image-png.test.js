import test from 'node:test'
import assert from 'node:assert/strict'
import { encodePngOptimised } from '../src/lib/image/png.js'
import { isAbortError } from '../src/utils/errors.js'
import { decodePng } from './helpers/png-decode.js'

const pixelsOf = (w, h, f) => {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4)
  return data
}
const encode = (w, h, data, extra = {}) =>
  encodePngOptimised({ width: w, height: h, readRows: (y, n) => data.subarray(y * w * 4, (y + n) * w * 4), ...extra })
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

test('a photo-like opaque image is written as RGB and decodes to exactly the same pixels', async () => {
  const data = pixelsOf(37, 23, (x, y) => [(x * 7) % 256, (y * 13) % 256, (x * y) % 256, 255])
  const result = await encode(37, 23, data)
  assert.equal(result.layout, 'rgb')
  assert.equal(result.reduced, false)
  const decoded = await decodePng(result.blob)
  assert.equal(decoded.colourType, 2)
  assert.ok(same(decoded.rgba, data))
  assert.equal(result.blob.type, 'image/png')
})

test('an image with transparency keeps its alpha channel exactly', async () => {
  const data = pixelsOf(40, 20, (x, y) => [(x * 11) % 256, (y * 9) % 256, (x + y) % 256, x % 5 === 0 ? 17 : x % 7 === 0 ? 0 : 255])
  const result = await encode(40, 20, data)
  assert.equal(result.layout, 'rgba')
  assert.ok(same((await decodePng(result.blob)).rgba, data))
})

test('few colours become an indexed PNG with the smallest bit depth that fits, exactly', async () => {
  const cases = [
    [2, 1, (x, y) => ((x + y) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255])],
    [4, 2, (x, y) => [[1, 2, 3, 255], [4, 5, 6, 255], [7, 8, 9, 255], [10, 11, 12, 255]][(x + y) % 4]],
    [16, 4, (x) => [(x % 16) * 16, 0, 0, 255]],
    [210, 8, (x) => [x, 255 - x, 3, 255]],
  ]
  for (const [colours, depth, f] of cases) {
    const data = pixelsOf(210, 7, f)
    const result = await encode(210, 7, data)
    assert.equal(result.layout, 'indexed')
    assert.equal(result.colours, colours)
    const decoded = await decodePng(result.blob)
    assert.equal(decoded.depth, depth, `${colours} colours`)
    assert.ok(same(decoded.rgba, data), `${colours} colours decode exactly`)
  }
})

test('indexed PNGs keep transparent entries exact (tRNS)', async () => {
  const data = pixelsOf(30, 6, (x) => (x % 3 === 0 ? [9, 9, 9, 0] : x % 3 === 1 ? [200, 10, 10, 128] : [10, 200, 10, 255]))
  const result = await encode(30, 6, data)
  const decoded = await decodePng(result.blob)
  assert.equal(result.layout, 'indexed')
  assert.ok(decoded.chunks.includes('tRNS'))
  assert.ok(same(decoded.rgba, data))
})

test('an opaque indexed image has no tRNS chunk', async () => {
  const decoded = await decodePng((await encode(10, 4, pixelsOf(10, 4, (x) => [x * 20, 0, 0, 255]))).blob)
  assert.ok(!decoded.chunks.includes('tRNS'))
  assert.deepEqual(decoded.chunks.filter((c) => c !== 'IDAT'), ['IHDR', 'PLTE', 'IEND'])
})

test('big images are read in bands and are still exact (rows from more than one band)', async () => {
  const w = 1300
  const h = 900 // more than one million pixels: two bands
  const data = pixelsOf(w, h, (x, y) => [(x * 3 + y) % 256, (y * 5) % 256, ((x ^ y) * 7) % 256, 255])
  const reads = []
  const result = await encodePngOptimised({
    width: w, height: h, readRows: (y, n) => { reads.push([y, n]); return data.subarray(y * w * 4, (y + n) * w * 4) },
  })
  assert.ok(reads.filter(([, n]) => n < h).length >= 2, 'read in bands')
  assert.ok(same((await decodePng(result.blob)).rgba, data))
})

test('it is smaller than uncompressed, and a smooth gradient compresses well (filters work)', async () => {
  const w = 256
  const h = 256
  const data = pixelsOf(w, h, (x, y) => [x, y, (x + y) >> 1, 255])
  const result = await encode(w, h, data)
  assert.ok(result.blob.size < w * h * 3 * 0.2, `${result.blob.size}`)
})

test('lossy colour reduction: palette of the asked size, labelled as reduced, close to the original', async () => {
  const w = 96
  const h = 96
  let seed = 5
  const noise = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) >>> 26)
  const data = pixelsOf(w, h, (x, y) => [x * 2 + noise(), y * 2 + noise(), (x + y) + noise(), 255])
  const exact = await encode(w, h, data)
  assert.equal(exact.reduced, false)
  const reduced = await encode(w, h, data, { reduceTo: 32 })
  assert.equal(reduced.reduced, true)
  assert.equal(reduced.layout, 'indexed')
  assert.ok(reduced.colours <= 32)
  assert.ok(reduced.blob.size < exact.blob.size)
  const decoded = await decodePng(reduced.blob)
  let worst = 0
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(decoded.rgba[i + c] - data[i + c]))
  assert.ok(worst < 120, `worst channel error ${worst}`)
  assert.ok(decoded.rgba.every((v, i) => i % 4 !== 3 || v === 255), 'stays opaque')
})

test('colour reduction keeps fully transparent pixels transparent, and never touches an image that already fits', async () => {
  const w = 64
  const h = 32
  const data = pixelsOf(w, h, (x, y) => (x < 8 ? [0, 0, 0, 0] : [x * 4, y * 7, (x * y) % 256, 255]))
  const reduced = await encode(w, h, data, { reduceTo: 16 })
  const decoded = await decodePng(reduced.blob)
  assert.equal(reduced.reduced, true)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) assert.equal(decoded.rgba[(y * w + x) * 4 + 3], x < 8 ? 0 : 255)

  const few = pixelsOf(20, 20, (x) => [x * 12, 0, 0, 255])
  const untouched = await encode(20, 20, few, { reduceTo: 64 })
  assert.equal(untouched.reduced, false)
  assert.ok(same((await decodePng(untouched.blob)).rgba, few))
})

test('colour reduction is skipped for soft transparency, and the image stays exact', async () => {
  const w = 64
  const h = 32
  const data = pixelsOf(w, h, (x, y) => [x * 4, y * 7, (x * y) % 256, x % 4 === 0 ? 100 : 255])
  const result = await encode(w, h, data, { reduceTo: 16 })
  assert.equal(result.reduced, false)
  assert.equal(result.reduceSkipped, 'soft-transparency')
  assert.ok(same((await decodePng(result.blob)).rgba, data))
})

test('no deflate available: a clear error for the caller to fall back on', async () => {
  await assert.rejects(encode(2, 2, pixelsOf(2, 2, () => [0, 0, 0, 255]), { createDeflate: () => null }), /not available/)
})

test('cancelling stops the work, rejects with an abort, and nothing is left running', async () => {
  const controller = new AbortController()
  const w = 1300
  const h = 900
  const data = pixelsOf(w, h, (x, y) => [x % 256, y % 256, 1, 255])
  let bands = 0
  await assert.rejects(
    encodePngOptimised({
      width: w, height: h, signal: controller.signal,
      readRows: (y, n) => { if (++bands === 3) controller.abort(); return data.subarray(y * w * 4, (y + n) * w * 4) },
    }),
    isAbortError,
  )
  assert.ok(bands <= 4, `stopped after ${bands} band reads`)
})

test('progress rises to 1', async () => {
  const seen = []
  await encode(20, 20, pixelsOf(20, 20, (x, y) => [x, y, 9, 255]), { onProgress: (p) => seen.push(p) })
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.every((p, i) => i === 0 || p >= seen[i - 1] - 1e-9))
})
