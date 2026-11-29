import test from 'node:test'
import assert from 'node:assert/strict'
import { FORMATS, getFormat, isLossy, INPUT_EXTENSIONS } from '../src/lib/image/formats.js'
import { detectCapabilities, encodableFormats, unavailableFormats } from '../src/lib/image/capabilities.js'
import { buildSettingFields } from '../src/lib/image/settings.js'

test('the five target formats, with their file extensions and mime types', () => {
  assert.deepEqual(FORMATS.map((f) => [f.id, f.label, f.extension, f.mime]), [
    ['png', 'PNG', 'png', 'image/png'],
    ['jpeg', 'JPG', 'jpg', 'image/jpeg'],
    ['webp', 'WebP', 'webp', 'image/webp'],
    ['avif', 'AVIF', 'avif', 'image/avif'],
    ['gif', 'GIF', 'gif', 'image/gif'],
  ])
})

test('only JPG, WebP and AVIF are lossy; JPG has no transparency; GIF is on/off', () => {
  assert.deepEqual(FORMATS.filter((f) => f.lossy).map((f) => f.id), ['jpeg', 'webp', 'avif'])
  assert.equal(isLossy('png'), false)
  assert.equal(isLossy('gif'), false)
  assert.equal(isLossy('nope'), false)
  assert.equal(getFormat('jpeg').transparency, 'none')
  assert.equal(getFormat('gif').transparency, 'binary')
  assert.equal(getFormat('png').transparency, 'full')
  assert.equal(getFormat('nope'), null)
})

test('inputs include every JPEG spelling', () => {
  for (const extension of ['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'webp', 'avif', 'gif']) assert.ok(INPUT_EXTENSIONS.includes(extension))
})

const env = ({ encode = [], decode = [], throws = [] } = {}) => ({
  canEncode: async (format) => { if (throws.includes(format.id)) throw new Error('boom'); return encode.includes(format.id) },
  canDecode: async (format) => { if (throws.includes(format.id)) throw new Error('boom'); return decode.includes(format.id) },
})

test('capability detection follows what the browser reports', async () => {
  const caps = await detectCapabilities(env({ encode: ['jpeg', 'webp'], decode: ['webp', 'avif'] }))
  assert.deepEqual(caps.encode, { png: true, jpeg: true, webp: true, avif: false, gif: true })
  assert.deepEqual(caps.decode, { png: true, jpeg: true, webp: true, avif: true, gif: true })
  assert.deepEqual(encodableFormats(caps).map((f) => f.id), ['png', 'jpeg', 'webp', 'gif'])
  assert.deepEqual(unavailableFormats(caps).map((f) => f.id), ['avif'])
})

test('a browser that cannot encode or decode WebP/AVIF/JPG is reported honestly', async () => {
  const caps = await detectCapabilities(env())
  assert.deepEqual(caps.encode, { png: true, jpeg: false, webp: false, avif: false, gif: true })
  assert.deepEqual(caps.decode, { png: true, jpeg: true, webp: false, avif: false, gif: true })
})

test('a probe that throws counts as unsupported', async () => {
  const caps = await detectCapabilities(env({ encode: ['jpeg', 'webp', 'avif'], decode: ['webp', 'avif'], throws: ['webp', 'avif'] }))
  assert.equal(caps.encode.webp, false)
  assert.equal(caps.encode.avif, false)
  assert.equal(caps.decode.avif, false)
  assert.equal(caps.encode.jpeg, true)
})

const allCaps = { encode: { png: true, jpeg: true, webp: true, avif: true, gif: true }, decode: { png: true, jpeg: true, webp: true, avif: true, gif: true } }

test('settings offer only formats the browser can encode', () => {
  const fields = buildSettingFields({ ...allCaps, encode: { ...allCaps.encode, avif: false, webp: false } })
  assert.deepEqual(fields[0].options.map((o) => o.value), ['png', 'jpeg', 'gif'])
  assert.equal(fields[0].default, 'jpeg')
  assert.match(fields[0].help({ format: 'png' }), /WebP, AVIF output is not available in this browser/)
})

test('the default format falls back when JPG cannot be encoded', () => {
  const fields = buildSettingFields({ ...allCaps, encode: { png: true, jpeg: false, webp: false, avif: false, gif: true } })
  assert.equal(fields[0].default, 'png')
})

test('nothing is said about missing formats when everything is available', () => {
  const [format] = buildSettingFields(allCaps)
  assert.doesNotMatch(format.help({ format: 'png' }), /not available/)
})

test('quality is shown only for lossy formats, and the background fill only for JPG', () => {
  const [, quality, background] = buildSettingFields(allCaps)
  for (const [id, lossy] of [['png', false], ['jpeg', true], ['webp', true], ['avif', true], ['gif', false]]) {
    assert.equal(quality.showWhen({ format: id }), lossy, `quality for ${id}`)
    assert.equal(background.showWhen({ format: id }), id === 'jpeg', `background for ${id}`)
  }
  assert.equal(quality.default, 85)
  assert.equal(background.default, 'white')
})

test('every format has a hint, and the JPG hint mentions missing transparency', () => {
  const [format] = buildSettingFields(allCaps)
  for (const f of FORMATS) assert.ok(format.help({ format: f.id }).length > 10)
  assert.match(format.help({ format: 'jpeg' }), /cannot store transparency/)
  assert.match(format.help({ format: 'gif' }), /256 colours/)
})
