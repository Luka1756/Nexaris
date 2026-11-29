import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectImage } from '../src/lib/image/inspect.js'
import { encodeGif } from '../src/lib/image/gif.js'
import { makePng } from './helpers/png.js'

const caps = (decode = {}) => ({ decode: { png: true, jpeg: true, webp: true, avif: true, gif: true, ...decode } })

test('a normal image has no warnings', async () => {
  assert.deepEqual(await inspectImage(new File([makePng(2, 2)], 'a.png'), caps()), [])
})

test('an animated GIF is flagged as soon as it is added', async () => {
  const still = encodeGif({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) }).bytes
  const start = 13 + 3 * 2 ** ((still[10] & 7) + 1)
  const block = still.subarray(start, still.length - 1)
  const animated = Uint8Array.from([...still.subarray(0, start), ...block, ...block, 0x3b])
  const notes = await inspectImage(new File([animated], 'spin.gif'), caps())
  assert.equal(notes.length, 1)
  assert.match(notes[0], /animated GIF.*first frame/)
})

test('an AVIF the browser cannot open is flagged', async () => {
  const avif = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0])
  assert.match((await inspectImage(new File([avif], 'a.avif'), caps({ avif: false })))[0], /can't open AVIF images/)
  assert.deepEqual(await inspectImage(new File([avif], 'a.avif'), caps()), [])
})
