import test from 'node:test'
import assert from 'node:assert/strict'
import { BAND_PIXELS, bandRowsFor, encodeGif, encodeGifBanded } from '../src/lib/image/gif.js'
import { convertImage } from '../src/lib/image/convert.js'
import { isAbortError } from '../src/utils/errors.js'
import { pixelAt, readGif } from './helpers/gif-reader.js'
import { fakeEnv, file, readsOf } from './helpers/fake-image-env.js'
import { noise, rowsOf, whole } from './helpers/pixels.js'

test('output does not depend on the band size', () => {
  const [w, h] = [37, 53]
  const data = whole(w, h, noise)
  const reference = encodeGif({ width: w, height: h, data }).bytes
  for (const bandRows of [1, 2, 7, 52, 53, 1000]) {
    assert.deepEqual(encodeGif({ width: w, height: h, data, bandRows }).bytes, reference, `bandRows ${bandRows}`)
  }
})

test('banded async encoder matches the in-memory encoder and round-trips pixels', async () => {
  const [w, h] = [30, 41]
  const data = whole(w, h, noise)
  const expected = encodeGif({ width: w, height: h, data })
  const result = await encodeGifBanded({ width: w, height: h, readRows: rowsOf(w, noise), bandRows: 6 })
  assert.deepEqual(result.bytes, expected.bytes)
  assert.equal(result.reducedColours, true)
  assert.equal(result.hasTransparency, true)
  const gif = readGif(result.bytes)
  // Transparent pixels stay transparent, across band boundaries too.
  for (const [x, y] of [[0, 0], [5, 7], [0, 35], [10, 14]]) assert.deepEqual(pixelAt(gif, y * w + x), [0, 0, 0, 0])
})

test('colours are kept exactly across bands when there are few', async () => {
  const colours = [[255, 0, 0], [0, 255, 0], [0, 0, 255]]
  const fn = (x, y) => [...colours[(x + y) % 3], 255]
  const result = await encodeGifBanded({ width: 9, height: 20, readRows: rowsOf(9, fn), bandRows: 3 })
  assert.equal(result.reducedColours, false)
  const gif = readGif(result.bytes)
  for (let y = 0; y < 20; y++) assert.deepEqual(pixelAt(gif, y * 9 + 4), [...colours[(4 + y) % 3], 255])
})

test('never reads more than one band at a time, and reads every row exactly twice', async () => {
  const [w, h, bandRows] = [16, 100, 8]
  const reads = []
  const inner = rowsOf(w, noise)
  await encodeGifBanded({
    width: w,
    height: h,
    bandRows,
    readRows: (y, rows) => {
      reads.push([y, rows])
      return inner(y, rows)
    },
  })
  assert.ok(reads.every(([, rows]) => rows <= bandRows))
  const perRow = new Array(h).fill(0)
  for (const [y, rows] of reads) for (let r = y; r < y + rows; r++) perRow[r]++
  assert.ok(perRow.every((n) => n === 2))
})

test('default band holds about BAND_PIXELS pixels, however wide the image is', () => {
  assert.equal(bandRowsFor(1024), BAND_PIXELS / 1024)
  assert.equal(bandRowsFor(BAND_PIXELS * 4), 1)
  assert.ok(bandRowsFor(3000) * 3000 <= BAND_PIXELS)
})

test('a tall image with many bands encodes correctly using default band sizes', async () => {
  const [w, h] = [50, 30000] // 1.5 million pixels: more than one default band
  const fn = (x, y) => [(y >> 8) & 255, (x % 2) * 100, 7, 255]
  const reads = []
  const inner = rowsOf(w, fn)
  const result = await encodeGifBanded({ width: w, height: h, readRows: (y, rows) => (reads.push(rows), inner(y, rows)) })
  assert.ok(reads.length >= 4, 'two passes over at least two bands')
  assert.ok(Math.max(...reads) * w <= BAND_PIXELS)
  const gif = readGif(result.bytes)
  assert.deepEqual([gif.width, gif.height], [w, h])
  assert.deepEqual(pixelAt(gif, 29999 * w + 1), [(29999 >> 8) & 255, 100, 7, 255])
})

test('progress is monotonic, ends at 1, and the page is given a turn between bands', async () => {
  const seen = []
  let pauses = 0
  await encodeGifBanded({
    width: 8,
    height: 40,
    readRows: rowsOf(8, noise),
    bandRows: 10,
    onProgress: (f) => seen.push(f),
    pause: async () => {
      pauses++
    },
  })
  assert.equal(seen.length, 8)
  assert.equal(pauses, 8)
  assert.ok(seen.every((f, i) => i === 0 || f >= seen[i - 1]))
  assert.equal(seen.at(-1), 1)
})

test('cancelling stops the encode at the next band with an abort error', async () => {
  const controller = new AbortController()
  let reads = 0
  const inner = rowsOf(8, noise)
  await assert.rejects(
    encodeGifBanded({
      width: 8,
      height: 80,
      bandRows: 10,
      signal: controller.signal,
      readRows: (y, rows) => {
        if (++reads === 3) controller.abort()
        return inner(y, rows)
      },
    }),
    isAbortError,
  )
  assert.equal(reads, 3, 'no further bands were read after cancelling')
})

test('convert: cancelling mid-GIF rejects with an abort error and still releases the canvas', async () => {
  const controller = new AbortController()
  // 60 million pixels (58 bands): far more than the test will ever read. The first pixel is semi-transparent,
  // so the transparency scan ends at once and the cancel lands inside the GIF encoder's own bands.
  const env = fakeEnv({
    width: 1000,
    height: 60000,
    pixels: (x, y) => (x === 0 && y === 0 ? [1, 2, 3, 128] : [255, 255, 255, 255]),
    onRead: () => { if (readsOf(env).length > 3) controller.abort() },
  })
  await assert.rejects(convertImage(file('a.png'), { format: 'gif', signal: controller.signal }, env), isAbortError)
  assert.ok(env.surfaces.every((surface) => surface.released))
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
  assert.ok(readsOf(env).some(([, rows]) => rows === bandRowsFor(1000)), 'the cancel happened among the encoder bands')
  assert.equal(readsOf(env).length, 4, 'no further bands were read after cancelling')
})

test('convert: every GIF read is a band, never the whole tall image', async () => {
  const [w, h] = [1000, 2600] // 2.6 million pixels
  const env = fakeEnv({ width: w, height: h, pixels: () => [200, 200, 200, 255] })
  const result = await convertImage(file('big.png'), { format: 'gif' }, env)
  const reads = readsOf(env).map(([, rows]) => rows)
  assert.ok(reads.every((rows) => rows * w <= BAND_PIXELS), 'no read exceeds one band')
  assert.ok(!reads.includes(h))
  const gif = readGif(new Uint8Array(await result.blob.arrayBuffer()))
  assert.deepEqual([gif.width, gif.height], [w, h])
})

test('there is no pixel limit for GIF beyond the format side limit of 65,535', async () => {
  const tall = await encodeGifBanded({ width: 1, height: 65535, readRows: rowsOf(1, () => [1, 2, 3, 255]) })
  assert.equal(readGif(tall.bytes).height, 65535)
  await assert.rejects(
    encodeGifBanded({ width: 65536, height: 1, readRows: () => new Uint8ClampedArray(0) }),
    /65,535/,
  )
})
