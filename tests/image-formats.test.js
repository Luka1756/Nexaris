import test from 'node:test'
import assert from 'node:assert/strict'
import { FORMATS, IMAGE_TYPES, INPUT_EXTENSIONS, INPUT_LABEL, INPUT_MIME_TYPES, RECOGNISED_ONLY, getFormat, getImageType, isLossy } from '../src/lib/image/formats.js'
import { checkFileContents, sniffBytes } from '../src/utils/files.js'
import { animationNote } from '../src/lib/image/pipeline.js'
import { inspectImage } from '../src/lib/image/inspect.js'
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

// ── metadata consistency ─────────────────────────────────

const unique = (list) => new Set(list).size === list.length
const bytesOf = (text) => new TextEncoder().encode(text)
const ftyp = (brand) => bytesOf(`\0\0\0\x18ftyp${brand}`)

// The first bytes of a real file of each type, for checking that sniffing and the metadata agree.
const HEADERS = {
  png: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpeg: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]),
  gif: bytesOf('GIF89a'),
  webp: bytesOf('RIFF\0\0\0\0WEBPVP8 '),
  avif: ftyp('avif'),
  heic: ftyp('heic'),
  bmp: Uint8Array.from([0x42, 0x4d, 1, 2, 3, 4, 0, 0, 0, 0]),
  svg: bytesOf('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
}

test('every format carries all the information the rest of the code reads from it', () => {
  for (const format of FORMATS) {
    for (const key of ['id', 'label', 'typeName', 'mime', 'extension', 'hint']) {
      assert.equal(typeof format[key], 'string', `${format.id}.${key}`)
      assert.ok(format[key].length > 0, `${format.id}.${key}`)
    }
    assert.ok(format.inputExtensions.includes(format.extension), `${format.id}: output extension is accepted as input`)
    assert.ok(['always', 'probe'].includes(format.encode), `${format.id}.encode`)
    assert.ok(['always', 'probe'].includes(format.decode), `${format.id}.decode`)
    assert.ok(['full', 'binary', 'none'].includes(format.transparency), `${format.id}.transparency`)
    assert.equal(typeof format.lossy, 'boolean')
    assert.equal(format.mime, `image/${format.id === 'jpeg' ? 'jpeg' : format.id}`)
  }
})

test('ids, mime types and extensions are not shared between formats', () => {
  assert.ok(unique(FORMATS.map((f) => f.id)))
  assert.ok(unique(FORMATS.map((f) => f.mime)))
  assert.ok(unique(IMAGE_TYPES.map((t) => t.id)), 'recognised-only types do not reuse a format id')
  assert.ok(unique(IMAGE_TYPES.flatMap((t) => t.inputExtensions)), 'an extension belongs to exactly one type')
})

test('the lists the tool accepts as input are derived from the formats', () => {
  assert.deepEqual(INPUT_EXTENSIONS, ['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'webp', 'avif', 'gif'])
  assert.deepEqual(INPUT_MIME_TYPES, ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif'])
  assert.equal(INPUT_LABEL, 'PNG, JPG, WebP, AVIF or GIF images')
})

test('formats the browser is asked about have a decode sample that really is that format', () => {
  for (const format of FORMATS) {
    if (format.decode !== 'probe') {
      assert.equal(format.decodeSample, undefined, `${format.id}: nothing to probe`)
      continue
    }
    assert.equal(typeof format.decodeSample, 'string', `${format.id}`)
    assert.equal(sniffBytes(Uint8Array.from(Buffer.from(format.decodeSample, 'base64'))), format.id, `${format.id}: sample`)
  }
})

test('sniffing a file of each known type gives back that type\'s id, and every id is a known type', () => {
  for (const type of IMAGE_TYPES) {
    assert.ok(HEADERS[type.id], `a header is listed for ${type.id}`)
    assert.equal(sniffBytes(HEADERS[type.id]), type.id)
    assert.ok(getImageType(type.id))
  }
})

test('every extension in the metadata is recognised when checking file contents', async () => {
  const rules = (extension) => ({ extensions: [extension] })
  for (const type of IMAGE_TYPES) {
    for (const extension of type.inputExtensions) {
      // Content of the same type is accepted; content that is clearly a PDF is refused and the message names the rule's type.
      const same = new File([HEADERS[type.id]], `a.${extension}`)
      assert.equal((await checkFileContents([same], rules(extension))).accepted.length, 1, extension)
      const pdf = new File([bytesOf('%PDF-1.4 x')], `b.${extension}`)
      const { rejected } = await checkFileContents([pdf], rules(extension))
      assert.equal(rejected.length, 1, `${extension}: a PDF is refused`)
    }
  }
})

test('rejection messages name an unaccepted image type the way the metadata does', async () => {
  const accept = { extensions: ['png'], label: 'PNG images' }
  for (const type of IMAGE_TYPES.filter((t) => t.id !== 'png')) {
    const { rejected } = await checkFileContents([new File([HEADERS[type.id]], 'photo.png')], accept)
    assert.equal(rejected.length, 1, type.id)
    assert.ok(rejected[0].message.includes(`looks like a ${type.typeName} file`), rejected[0].message)
  }
  assert.equal(getImageType('jpeg').typeName, 'JPEG', 'the long-standing wording is kept')
  assert.equal(getImageType('heic').typeName, 'HEIC/HEIF')
})

test('the JFIF spelling of JPEG is recognised like the others', async () => {
  const jpeg = new File([HEADERS.jpeg], 'scan.jfif')
  assert.equal((await checkFileContents([jpeg], { extensions: ['jfif'] })).accepted.length, 1)
  const png = new File([HEADERS.png], 'scan.jfif')
  assert.equal((await checkFileContents([png], { extensions: ['jfif'] })).rejected.length, 1)
})

test('recognised-only types are not offered as conversion formats', () => {
  assert.deepEqual(RECOGNISED_ONLY.map((t) => t.id), ['heic', 'bmp', 'svg'])
  for (const type of RECOGNISED_ONLY) assert.equal(getFormat(type.id), null)
  assert.ok(!INPUT_EXTENSIONS.some((e) => RECOGNISED_ONLY.some((t) => t.inputExtensions.includes(e))))
})

test('capability detection never probes formats that are marked as always available', async () => {
  const probed = []
  const spy = { canEncode: async (f) => (probed.push(`e:${f.id}`), false), canDecode: async (f) => (probed.push(`d:${f.id}`), false) }
  const found = await detectCapabilities(spy)
  assert.deepEqual(probed, ['e:jpeg', 'e:webp', 'd:webp', 'e:avif', 'd:avif'])
  for (const format of FORMATS) {
    if (format.encode === 'always') assert.equal(found.encode[format.id], true, format.id)
    if (format.decode === 'always') assert.equal(found.decode[format.id], true, format.id)
  }
})

test('settings text comes from the formats', () => {
  const fields = buildSettingFields({ encode: { png: true, jpeg: true, webp: true, avif: true, gif: true }, decode: {} })
  const help = fields.find((f) => f.id === 'format').help
  for (const format of FORMATS) assert.equal(help({ format: format.id }), format.hint)
})

test('animated-file wording comes from the formats and only covers types we can detect', async () => {
  assert.deepEqual(FORMATS.filter((f) => f.animatedLabel).map((f) => f.id), ['png', 'webp', 'gif'])
  assert.match(animationNote('gif'), /animated GIF\./)
  assert.match(animationNote('webp'), /animated WebP\./)
  assert.match(animationNote('png'), /animated PNG \(APNG\)\./)
  assert.match(animationNote('jpeg'), /animated image\./)
  assert.match(animationNote(null), /animated image\./)
})

test('a file the browser cannot open is named by its format label', async () => {
  const caps = { decode: { png: true, jpeg: true, webp: false, avif: false, gif: true } }
  const webp = new File([HEADERS.webp], 'a.webp')
  const avif = new File([HEADERS.avif], 'a.avif')
  assert.match((await inspectImage(webp, caps))[0], /can't open WebP images/)
  assert.match((await inspectImage(avif, caps))[0], /can't open AVIF images/)
})
