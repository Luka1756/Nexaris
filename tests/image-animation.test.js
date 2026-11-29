import test from 'node:test'
import assert from 'node:assert/strict'
import { detectAnimation } from '../src/lib/image/animation.js'
import { encodeGif } from '../src/lib/image/gif.js'
import { makeApng, makePng } from './helpers/png.js'

const rgba = (w, h, colour = [255, 0, 0, 255]) => Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => colour[i % 4])
const stillGif = (w = 2, h = 2) => encodeGif({ width: w, height: h, data: rgba(w, h) }).bytes

// Builds a multi-frame GIF by repeating the image block of a still GIF (global palette, no local ones).
function animatedGif(frames) {
  const still = stillGif()
  const tableBytes = 3 * 2 ** ((still[10] & 7) + 1)
  const start = 13 + tableBytes
  const block = still.subarray(start, still.length - 1)
  return Uint8Array.from([...still.subarray(0, start), ...Array.from({ length: frames }, () => [...block]).flat(), 0x3b])
}

const blob = (bytes) => new Blob([bytes])

test('a still GIF is not animated', async () => {
  assert.deepEqual(await detectAnimation(blob(stillGif())), { type: 'gif', animated: false })
})

test('a GIF with several frames is animated', async () => {
  assert.deepEqual(await detectAnimation(blob(animatedGif(2))), { type: 'gif', animated: true })
  assert.deepEqual(await detectAnimation(blob(animatedGif(5))), { type: 'gif', animated: true })
})

test('a GIF with one frame built the same way is still not animated', async () => {
  assert.equal((await detectAnimation(blob(animatedGif(1)))).animated, false)
})

test('a truncated GIF does not crash detection', async () => {
  const bytes = animatedGif(2)
  assert.equal((await detectAnimation(blob(bytes.subarray(0, 20)))).animated, false)
})

test('animated GIFs with frames past the first read window are still detected', async () => {
  // Image data larger than one 64 KB read window, then a second frame.
  const w = 400
  const h = 400
  let seed = 12345
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) >>> 24)
  const noisy = Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : random()))
  const first = encodeGif({ width: w, height: h, data: noisy }).bytes
  assert.ok(first.length > 70 * 1024, `first frame only ${first.length} bytes`)
  const tableBytes = 3 * 2 ** ((first[10] & 7) + 1)
  const start = 13 + tableBytes
  const block = first.subarray(start, first.length - 1)
  const two = Uint8Array.from([...first.subarray(0, start), ...block, ...block, 0x3b])
  assert.equal((await detectAnimation(blob(two))).animated, true)
  assert.equal((await detectAnimation(blob(first))).animated, false)
})

test('PNG: plain is not animated, APNG is', async () => {
  assert.deepEqual(await detectAnimation(blob(makePng(4, 4))), { type: 'png', animated: false })
  assert.deepEqual(await detectAnimation(blob(makeApng())), { type: 'png', animated: true })
})

test('WebP: animation flag in the VP8X header', async () => {
  const webp = (flags) => {
    const bytes = new Uint8Array(40)
    bytes.set([0x52, 0x49, 0x46, 0x46, 32, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, flags])
    return bytes
  }
  assert.deepEqual(await detectAnimation(blob(webp(0x02))), { type: 'webp', animated: true })
  assert.deepEqual(await detectAnimation(blob(webp(0x10))), { type: 'webp', animated: false })
})

test('other and unknown data is reported without error', async () => {
  assert.deepEqual(await detectAnimation(blob(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0]))), { type: 'jpeg', animated: false })
  assert.deepEqual(await detectAnimation(blob(Uint8Array.from([1, 2, 3]))), { type: null, animated: false })
  assert.deepEqual(await detectAnimation(blob(new Uint8Array(0))), { type: null, animated: false })
})
