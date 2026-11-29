import test from 'node:test'
import assert from 'node:assert/strict'
import { formatBytes, describeSizeChange, pluralise, sizeSummary } from '../src/utils/format.js'

test('formatBytes', () => {
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(1023), '1023 B')
  assert.equal(formatBytes(1536), '1.5 KB')
  assert.equal(formatBytes(10 * 1024), '10 KB')
  assert.equal(formatBytes(5 * 1024 * 1024), '5 MB')
  assert.equal(formatBytes(1024 ** 3 * 2.5), '2.5 GB')
  assert.equal(formatBytes(-1), '—')
  assert.equal(formatBytes(NaN), '—')
})

test('describeSizeChange', () => {
  assert.equal(describeSizeChange(1000, 250), '75% smaller')
  assert.equal(describeSizeChange(1000, 1120), '12% larger')
  assert.equal(describeSizeChange(1000, 1001), 'about the same size')
  assert.equal(describeSizeChange(0, 10), '')
})

test('pluralise', () => {
  assert.equal(pluralise(1, 'file'), '1 file')
  assert.equal(pluralise(0, 'file'), '0 files')
  assert.equal(pluralise(3, 'file'), '3 files')
})

test('sizeSummary', () => {
  assert.equal(sizeSummary(2048, 1024), '2 KB → 1 KB · 50% smaller')
  assert.equal(sizeSummary(1000, 1500), '1000 B → 1.5 KB · 50% larger')
  assert.equal(sizeSummary(1000, 1000), '1000 B → 1000 B · about the same size')
})
