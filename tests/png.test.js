import test from 'node:test'
import assert from 'node:assert/strict'
import { makePng, pngSize } from './helpers/png.js'
import { sniffBytes } from '../src/utils/files.js'

test('test PNG helper produces a PNG that sniffs as png and reports its size', () => {
  const png = makePng(40, 20)
  assert.equal(sniffBytes(new Uint8Array(png)), 'png')
  assert.deepEqual(pngSize(png), { width: 40, height: 20 })
})
