import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeGif } from '../src/lib/image/gif.js'
import { ToolError } from '../src/utils/errors.js'
import { pixelAt, readGif } from './helpers/gif-reader.js'

const fromPixels = (w, h, fn) => {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fn(x, y), (y * w + x) * 4)
  return { width: w, height: h, data }
}

test('encodes a valid GIF89a header with the right size', () => {
  const { bytes } = encodeGif(fromPixels(7, 3, () => [10, 20, 30, 255]))
  assert.equal(String.fromCharCode(...bytes.subarray(0, 6)), 'GIF89a')
  assert.equal(bytes.at(-1), 0x3b)
  const gif = readGif(bytes)
  assert.equal(gif.width, 7)
  assert.equal(gif.height, 3)
  assert.equal(gif.frames.length, 1)
})

test('keeps a few colours exactly', () => {
  const colours = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]]
  const source = fromPixels(8, 8, (x, y) => [...colours[(x + y) % 4], 255])
  const result = encodeGif(source)
  assert.equal(result.reducedColours, false)
  assert.equal(result.hasTransparency, false)
  const gif = readGif(result.bytes)
  for (let i = 0; i < 64; i++) assert.deepEqual(pixelAt(gif, i), [...source.data.subarray(i * 4, i * 4 + 3), 255])
})

test('a single-colour image works (palette padded to the minimum size)', () => {
  const gif = readGif(encodeGif(fromPixels(3, 3, () => [1, 2, 3, 255])).bytes)
  assert.deepEqual(pixelAt(gif, 4), [1, 2, 3, 255])
})

test('1x1 image', () => {
  assert.deepEqual(pixelAt(readGif(encodeGif(fromPixels(1, 1, () => [9, 8, 7, 255])).bytes), 0), [9, 8, 7, 255])
})

test('transparent pixels become the transparent index', () => {
  const source = fromPixels(4, 4, (x, y) => (x < 2 ? [0, 0, 0, 0] : [200, 100, 50, 255]))
  const result = encodeGif(source)
  assert.equal(result.hasTransparency, true)
  assert.equal(result.partialAlpha, false)
  const gif = readGif(result.bytes)
  assert.notEqual(gif.transparentIndex, null)
  assert.deepEqual(pixelAt(gif, 0), [0, 0, 0, 0])
  assert.deepEqual(pixelAt(gif, 3), [200, 100, 50, 255])
})

test('semi-transparent pixels are hardened one way or the other, and reported', () => {
  const source = fromPixels(2, 1, (x) => (x === 0 ? [255, 0, 0, 200] : [0, 255, 0, 40]))
  const result = encodeGif(source)
  assert.equal(result.partialAlpha, true)
  const gif = readGif(result.bytes)
  assert.deepEqual(pixelAt(gif, 0), [255, 0, 0, 255]) // alpha 200 -> solid
  assert.deepEqual(pixelAt(gif, 1), [0, 0, 0, 0]) // alpha 40 -> transparent
})

test('a big dictionary (resets and code-size growth) decodes back exactly', () => {
  // 200 distinct colours in a pseudo-random order: forces the LZW table to fill and reset.
  const palette = Array.from({ length: 200 }, (_, i) => [i, (i * 37) % 256, (i * 91) % 256])
  const source = fromPixels(120, 90, (x, y) => [...palette[((x * 131 + y * 71 + x * y) >>> 0) % 200], 255])
  const result = encodeGif(source)
  assert.equal(result.reducedColours, false)
  const gif = readGif(result.bytes)
  for (let i = 0; i < 120 * 90; i++) assert.deepEqual(pixelAt(gif, i), [...source.data.subarray(i * 4, i * 4 + 3), 255], `pixel ${i}`)
})

test('more than 256 colours are reduced, and stay close to the original', () => {
  const source = fromPixels(64, 64, (x, y) => [x * 4, y * 4, (x + y) * 2, 255])
  const result = encodeGif(source)
  assert.equal(result.reducedColours, true)
  const gif = readGif(result.bytes)
  assert.ok(gif.palette.length <= 256)
  let worst = 0
  for (let i = 0; i < 64 * 64; i++) {
    const got = pixelAt(gif, i)
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(got[c] - source.data[i * 4 + c]))
  }
  assert.ok(worst <= 40, `worst channel error ${worst}`)
})

test('reduction with transparency keeps a slot for transparent pixels', () => {
  const source = fromPixels(40, 40, (x, y) => (y < 5 ? [0, 0, 0, 0] : [x * 6, y * 6, 100, 255]))
  const result = encodeGif(source)
  assert.equal(result.reducedColours, true)
  assert.equal(result.hasTransparency, true)
  const gif = readGif(result.bytes)
  assert.ok(gif.palette.length <= 256)
  assert.deepEqual(pixelAt(gif, 3), [0, 0, 0, 0])
  assert.equal(pixelAt(gif, 40 * 20)[3], 255)
})

test('rejects images that GIF cannot hold', () => {
  assert.throws(() => encodeGif({ width: 0, height: 5, data: new Uint8ClampedArray(0) }), ToolError)
  assert.throws(() => encodeGif({ width: 70000, height: 1, data: new Uint8ClampedArray(280000) }), /65,535/)
})
