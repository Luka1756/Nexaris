import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeNote } from '../src/components/tool/file-list.js'

test('file notes: plain strings stay amber warnings, so other tools look the same', () => {
  assert.deepEqual(describeNote('Large file'), { text: 'Large file', kind: 'warning' })
})

test('file notes: info, warning and error are distinct kinds', () => {
  assert.deepEqual(describeNote({ text: 'MP4 · 1080p', kind: 'info' }), { text: 'MP4 · 1080p', kind: 'info' })
  assert.equal(describeNote({ text: 'x', kind: 'warning' }).kind, 'warning')
  assert.equal(describeNote({ text: 'x', kind: 'error' }).kind, 'error')
})

test('file notes: an unknown kind falls back to a warning rather than looking healthy', () => {
  assert.equal(describeNote({ text: 'x', kind: 'weird' }).kind, 'warning')
  assert.equal(describeNote({ text: 'x' }).kind, 'warning')
})
