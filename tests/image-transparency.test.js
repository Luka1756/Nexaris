import test from 'node:test'
import assert from 'node:assert/strict'
import { scanTransparency } from '../src/lib/image/transparency.js'

const image = (width, height, alphaAt = () => 255) => (y, rows) => {
  const data = new Uint8ClampedArray(width * rows * 4)
  for (let r = 0; r < rows; r++) for (let x = 0; x < width; x++) data[(r * width + x) * 4 + 3] = alphaAt(x, y + r)
  return data
}

test('an opaque image has no transparency', () => {
  assert.deepEqual(scanTransparency(image(5, 5), 5, 5), { transparent: false, partial: false })
})

test('fully transparent pixels are found, and are not "partial"', () => {
  assert.deepEqual(scanTransparency(image(5, 5, (x, y) => (x === 2 && y === 3 ? 0 : 255)), 5, 5), { transparent: true, partial: false })
})

test('semi-transparent pixels count as partial', () => {
  assert.deepEqual(scanTransparency(image(5, 5, (x, y) => (x === 0 && y === 4 ? 128 : 255)), 5, 5), { transparent: true, partial: true })
})

test('it finds transparency in a later band and reads the image in bands', () => {
  const calls = []
  const read = image(4, 300, (x, y) => (y === 299 ? 0 : 255))
  const result = scanTransparency((y, rows) => { calls.push([y, rows]); return read(y, rows) }, 4, 300, { bandRows: 100 })
  assert.equal(result.transparent, true)
  assert.deepEqual(calls, [[0, 100], [100, 100], [200, 100]])
})

test('it stops reading as soon as the answer is certain', () => {
  let reads = 0
  const read = image(4, 1000, (x, y) => (y === 0 ? 0 : 255))
  scanTransparency((y, rows) => { reads++; return read(y, rows) }, 4, 1000, { bandRows: 10, needPartial: false })
  assert.equal(reads, 1)
})

test('an odd final band is handled', () => {
  const result = scanTransparency(image(3, 7, (x, y) => (y === 6 ? 10 : 255)), 3, 7, { bandRows: 4 })
  assert.deepEqual(result, { transparent: true, partial: true })
})
