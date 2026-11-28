import test from 'node:test'
import assert from 'node:assert/strict'
import { splitName, sanitizeFilename, outputName, uniqueNames } from '../src/utils/filenames.js'

test('splitName', () => {
  assert.deepEqual(splitName('photo.final.png'), { base: 'photo.final', extension: 'png' })
  assert.deepEqual(splitName('noext'), { base: 'noext', extension: '' })
  assert.deepEqual(splitName('.hidden'), { base: '.hidden', extension: '' })
  assert.deepEqual(splitName('C:\\dir\\a.txt'), { base: 'a', extension: 'txt' })
})

test('sanitizeFilename', () => {
  assert.equal(sanitizeFilename('a/b\\c:d*e?.png'), 'c_d_e_.png')
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd')
  assert.equal(sanitizeFilename('  ...name...  .png'), 'name.png')
  assert.equal(sanitizeFilename('con.txt'), '_con.txt')
  assert.equal(sanitizeFilename('', 'out'), 'out')
  assert.equal(sanitizeFilename('???.png'), '___.png')
  assert.equal(sanitizeFilename('héllo wörld 写真.png'), 'héllo wörld 写真.png')
  assert.ok(sanitizeFilename('x'.repeat(300) + '.png').length <= 124)
})

test('outputName', () => {
  assert.equal(outputName('holiday.png', { extension: 'webp' }), 'holiday.webp')
  assert.equal(outputName('holiday.png', { extension: '.jpg', suffix: '-small' }), 'holiday-small.jpg')
  assert.equal(outputName('holiday.png', { suffix: '-edited' }), 'holiday-edited.png')
  assert.equal(outputName('report', { extension: 'pdf' }), 'report.pdf')
  assert.equal(outputName('a.b.c.png', { extension: 'jpg' }), 'a.b.c.jpg')
})

test('uniqueNames is case-insensitive and keeps order', () => {
  assert.deepEqual(uniqueNames(['a.png', 'a.png', 'A.png', 'b.png']), ['a.png', 'a (2).png', 'A (3).png', 'b.png'])
  assert.deepEqual(uniqueNames(['x', 'x']), ['x', 'x (2)'])
})
