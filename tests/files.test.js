import test from 'node:test'
import assert from 'node:assert/strict'
import {
  validateFiles, checkFileContents, sniffBytes, isAcceptedType, acceptAttribute, describeAccept,
  getExtension, isLargeFile, LARGE_FILE_BYTES,
} from '../src/utils/files.js'

const file = (name, bytes = [1, 2, 3], type = '', lastModified = 1) =>
  new File([new Uint8Array(bytes)], name, { type, lastModified })
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const images = { extensions: ['png', 'jpg'], mimeTypes: ['image/png', 'image/jpeg'], label: 'PNG or JPG images' }

test('getExtension', () => {
  assert.equal(getExtension('a.PNG'), 'png')
  assert.equal(getExtension('a.tar.gz'), 'gz')
  assert.equal(getExtension('.gitignore'), '')
  assert.equal(getExtension('noext'), '')
  assert.equal(getExtension('trailing.'), '')
  assert.equal(getExtension('dir.v2/file'), '')
})

test('isAcceptedType: extension or MIME, wildcard, no rules', () => {
  assert.equal(isAcceptedType(file('a.png'), images), true)
  assert.equal(isAcceptedType(file('a.PNG'), images), true)
  assert.equal(isAcceptedType(file('noext', [1], 'image/jpeg'), images), true)
  assert.equal(isAcceptedType(file('a.txt', [1], 'text/plain'), images), false)
  assert.equal(isAcceptedType(file('a.xyz', [1], 'image/webp'), { mimeTypes: ['image/*'] }), true)
  assert.equal(isAcceptedType(file('a.xyz'), { mimeTypes: ['image/*'] }), false)
  assert.equal(isAcceptedType(file('anything.bin')), true)
  assert.equal(isAcceptedType(file('a.png'), { extensions: ['.PNG'] }), true)
})

test('acceptAttribute and describeAccept', () => {
  assert.equal(acceptAttribute(images), '.png,.jpg,image/png,image/jpeg')
  assert.equal(acceptAttribute({}), '')
  assert.equal(describeAccept(images), 'PNG or JPG images')
  assert.equal(describeAccept({ extensions: ['pdf', 'svg'] }), 'PDF, SVG')
  assert.equal(describeAccept({}), 'any file')
})

test('validateFiles accepts valid files and has no default limits', () => {
  const many = Array.from({ length: 500 }, (_, i) => file(`f${i}.png`))
  const { accepted, rejected } = validateFiles(many, { accept: images })
  assert.equal(accepted.length, 500)
  assert.equal(rejected.length, 0)
})

test('validateFiles rejects empty, wrong type, too large', () => {
  const { accepted, rejected } = validateFiles(
    [file('empty.png', []), file('doc.txt'), file('big.png', new Array(2048).fill(1)), file('ok.png')],
    { accept: images, maxFileSize: 1024 },
  )
  assert.deepEqual(accepted.map((f) => f.name), ['ok.png'])
  assert.deepEqual(rejected.map((r) => r.kind), ['empty', 'type', 'size'])
  assert.match(rejected[1].message, /PNG or JPG images/)
  assert.match(rejected[2].message, /2 KB.*1 KB/)
})

test('validateFiles detects duplicates against existing files and within the batch', () => {
  const a = file('a.png')
  const { accepted, rejected } = validateFiles([file('a.png'), file('b.png'), file('b.png')], { accept: images }, [a])
  assert.deepEqual(accepted.map((f) => f.name), ['b.png'])
  assert.deepEqual(rejected.map((r) => r.kind), ['duplicate', 'duplicate'])
  // same name but different content size is not a duplicate
  assert.equal(validateFiles([file('a.png', [1, 2])], { accept: images }, [a]).accepted.length, 1)
})

test('validateFiles enforces maxFiles including existing files', () => {
  const existing = [file('a.png', [1], '', 1)]
  const { accepted, rejected } = validateFiles(
    [file('b.png'), file('c.png'), file('d.png')], { accept: images, maxFiles: 3 }, existing,
  )
  assert.equal(accepted.length, 2)
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].kind, 'count')
})

test('validateFiles single-file mode takes the first file and replaces existing', () => {
  const existing = [file('old.png')]
  const { accepted, rejected } = validateFiles([file('a.png'), file('b.png')], { accept: images, multiple: false }, existing)
  assert.deepEqual(accepted.map((f) => f.name), ['a.png'])
  assert.deepEqual(rejected.map((r) => r.kind), ['count'])
  // re-adding the same file in single mode is not a duplicate of the one being replaced
  assert.equal(validateFiles([existing[0]], { accept: images, multiple: false }, existing).accepted.length, 1)
})

test('isLargeFile uses the 100 MB threshold', () => {
  assert.equal(isLargeFile({ size: LARGE_FILE_BYTES - 1 }), false)
  assert.equal(isLargeFile({ size: LARGE_FILE_BYTES }), true)
})

test('sniffBytes recognises common formats', () => {
  const b = (...v) => Uint8Array.from(v)
  const text = (s) => new TextEncoder().encode(s)
  assert.equal(sniffBytes(Uint8Array.from(PNG)), 'png')
  assert.equal(sniffBytes(b(0xff, 0xd8, 0xff, 0xe0)), 'jpeg')
  assert.equal(sniffBytes(text('GIF89a....')), 'gif')
  assert.equal(sniffBytes(text('RIFF\0\0\0\0WEBPVP8 ')), 'webp')
  assert.equal(sniffBytes(text('RIFF\0\0\0\0WAVEfmt ')), 'wav')
  assert.equal(sniffBytes(text('RIFF\0\0\0\0AVI LIST')), null)
  assert.equal(sniffBytes(text('OggS\0')), 'ogg')
  assert.equal(sniffBytes(text('fLaC\0')), 'flac')
  assert.equal(sniffBytes(text('ID3\x03\0')), 'mp3')
  assert.equal(sniffBytes(b(0xff, 0xfb, 0x90, 0x00)), 'mp3')
  assert.equal(sniffBytes(b(0xff, 0xf1, 0x50, 0x80)), null) // AAC ADTS, not identified
  assert.equal(sniffBytes(text('\0\0\0\x18ftypisom')), 'mp4')
  assert.equal(sniffBytes(text('\0\0\0\x18ftypheic')), 'heic')
  assert.equal(sniffBytes(text('\0\0\0\x18ftypavif')), 'avif')
  assert.equal(sniffBytes(text('\0\0\0\x18ftypavis')), 'avif')
  assert.equal(sniffBytes(text('\0\0\0\x18ftypqt  ')), null)
  assert.equal(sniffBytes(Uint8Array.from([0x42, 0x4d, 1, 2, 3, 4, 0, 0, 0, 0])), 'bmp')
  assert.equal(sniffBytes(text('junk\n%PDF-1.7\n')), 'pdf')
  assert.equal(sniffBytes(text('\uFEFF<?xml version="1.0"?><svg xmlns="x"></svg>')), 'svg')
  assert.equal(sniffBytes(b(0x1a, 0x45, 0xdf, 0xa3, 0x01)), 'webm') // WebM (and Matroska, which shares the header)
  assert.equal(sniffBytes(text('hello world')), null)
})

test('checkFileContents rejects a PDF renamed to .png but allows unknown content', async () => {
  const fake = file('fake.png', Array.from(new TextEncoder().encode('%PDF-1.4 stuff')))
  const real = file('real.png', PNG)
  const unknown = file('odd.png', [9, 9, 9, 9])
  const { accepted, rejected } = await checkFileContents([fake, real, unknown], images)
  assert.deepEqual(accepted.map((f) => f.name), ['real.png', 'odd.png'])
  assert.equal(rejected[0].kind, 'content')
  assert.match(rejected[0].message, /PDF/)
})

test('checkFileContents skips when no identifiable types are accepted', async () => {
  const f = file('a.xyz', Array.from(new TextEncoder().encode('%PDF-1.4')))
  const { accepted } = await checkFileContents([f], { extensions: ['xyz'] })
  assert.equal(accepted.length, 1)
  assert.equal((await checkFileContents([f], {})).accepted.length, 1)
})

test('checkFileContents accepts jpg files with .jpeg/.jpg naming', async () => {
  const jpeg = file('p.jpg', [0xff, 0xd8, 0xff, 0xe0, 0, 0])
  assert.equal((await checkFileContents([jpeg], images)).accepted.length, 1)
})

test('checkFileContents names a HEIC file that is not accepted, and accepts AVIF when listed', async () => {
  const heic = file('photo.png', Array.from(new TextEncoder().encode('\0\0\0\x18ftypheic')))
  const avif = file('photo.avif', Array.from(new TextEncoder().encode('\0\0\0\x18ftypavif')))
  const rules = { extensions: ['png', 'avif'], label: 'PNG or AVIF images' }
  const { accepted, rejected } = await checkFileContents([heic, avif], rules)
  assert.deepEqual(accepted.map((f) => f.name), ['photo.avif'])
  assert.match(rejected[0].message, /HEIC\/HEIF/)
})

// ── AVIF files that use the generic HEIF brand ──────────

// An ISO media "ftyp" box: size, "ftyp", major brand, minor version, then the compatible brands.
function ftypBox(major, compatible = []) {
  const bytes = new Uint8Array(16 + compatible.length * 4)
  new DataView(bytes.buffer).setUint32(0, bytes.length)
  const write = (offset, text) => [...text].forEach((c, i) => { bytes[offset + i] = c.charCodeAt(0) })
  write(4, 'ftyp')
  write(8, major)
  compatible.forEach((brand, i) => write(16 + i * 4, brand))
  return bytes
}

test('an AVIF whose major brand is mif1 is AVIF, not HEIC, when it lists avif as a compatible brand', () => {
  assert.equal(sniffBytes(ftypBox('mif1', ['avif', 'miaf', 'mif1'])), 'avif')
  assert.equal(sniffBytes(ftypBox('mif1', ['mif1', 'miaf', 'avis'])), 'avif')
  assert.equal(sniffBytes(ftypBox('msf1', ['avis'])), 'avif')
})

test('mif1 files without an AVIF brand are still HEIC, and other brands are unchanged', () => {
  assert.equal(sniffBytes(ftypBox('mif1', ['heic', 'mif1'])), 'heic')
  assert.equal(sniffBytes(ftypBox('mif1')), 'heic')
  assert.equal(sniffBytes(ftypBox('mif1', ['miaf'])), 'heic')
  assert.equal(sniffBytes(ftypBox('heic', ['mif1', 'heic'])), 'heic')
  assert.equal(sniffBytes(ftypBox('avif', ['mif1', 'heic'])), 'avif', 'a major brand of avif always wins')
  assert.equal(sniffBytes(ftypBox('isom', ['avif'])), 'mp4', 'only the generic HEIF brands look at the compatible list')
  assert.equal(sniffBytes(ftypBox('qt  ', ['avif'])), null)
})

test('brand lists that are cut short or lie about their size do not confuse sniffing', () => {
  const box = ftypBox('mif1', ['miaf', 'avif'])
  assert.equal(sniffBytes(box.subarray(0, 20)), 'heic', 'the avif brand was cut off')
  assert.equal(sniffBytes(box.subarray(0, 24)), 'avif')
  const lying = Uint8Array.from(box)
  new DataView(lying.buffer).setUint32(0, 0x7fffffff)
  assert.equal(sniffBytes(lying), 'avif', 'a huge size field is limited to the bytes we have')
  const tiny = Uint8Array.from(box)
  new DataView(tiny.buffer).setUint32(0, 8)
  assert.equal(sniffBytes(tiny), 'heic', 'a size field too small to hold brands lists none')
})

test('an AVIF file with a mif1 major brand is accepted where AVIF is accepted, and a real HEIC is still refused', async () => {
  const avif = file('photo.avif', Array.from(ftypBox('mif1', ['avif', 'miaf', 'mif1'])))
  const heic = file('photo.avif', Array.from(ftypBox('mif1', ['heic', 'mif1'])))
  const rules = { extensions: ['png', 'avif'], label: 'PNG or AVIF images' }
  const { accepted, rejected } = await checkFileContents([avif, heic], rules)
  assert.deepEqual(accepted, [avif])
  assert.equal(rejected.length, 1)
  assert.match(rejected[0].message, /looks like a HEIC\/HEIF file/)
})
