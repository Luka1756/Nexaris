import test from 'node:test'
import assert from 'node:assert/strict'
import { BACKGROUNDS, convertImage, convertImages, outputFilename } from '../src/lib/image/convert.js'
import { ToolError, isAbortError } from '../src/utils/errors.js'
import { sniffBytes } from '../src/utils/files.js'
import { encodeGif } from '../src/lib/image/gif.js'
import { makeApng, makePng } from './helpers/png.js'
import { pixelAt, readGif } from './helpers/gif-reader.js'

// Bytes a real encoder would start with, per mime type.
const HEADERS = {
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0],
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0],
  'image/webp': [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  'image/avif': [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66],
}

/**
 * A pretend browser: records every call, decodes to a fixed size, and "encodes" by returning a blob with
 * the right header. `pixels(x, y)` gives the RGBA of the decoded image.
 */
function fakeEnv({ width = 4, height = 3, pixels = () => [10, 20, 30, 255], decodeError = null, blobFor = null, nullBlob = false, onDecode = null } = {}) {
  const calls = []
  const env = {
    calls,
    async decode(file) {
      calls.push(`decode:${file.name}`)
      await onDecode?.()
      if (decodeError) throw decodeError
      return { width, height, close: () => calls.push('bitmap.close') }
    },
    createSurface(w, h) {
      calls.push(`surface:${w}x${h}`)
      return {
        drawImage: () => calls.push('draw'),
        fillBehind: (css) => calls.push(`fillBehind:${css}`),
        readRows(y, rows) {
          calls.push(`read:${y}:${rows}`)
          const data = new Uint8ClampedArray(w * rows * 4)
          for (let r = 0; r < rows; r++) for (let x = 0; x < w; x++) data.set(pixels(x, y + r), (r * w + x) * 4)
          return data
        },
        async toBlob(mime, quality) {
          calls.push(`toBlob:${mime}:${quality}`)
          if (nullBlob) return null
          return new Blob([Uint8Array.from(blobFor ? blobFor(mime) : (HEADERS[mime] ?? [0]))], { type: mime })
        },
        release: () => calls.push('release'),
      }
    },
    yieldToUI: async () => calls.push('yield'),
  }
  return env
}

const file = (name, bytes = makePng(2, 2)) => new File([bytes], name)
const caps = (over = {}) => ({
  encode: { png: true, jpeg: true, webp: true, avif: true, gif: true, ...over.encode },
  decode: { png: true, jpeg: true, webp: true, avif: true, gif: true, ...over.decode },
})
const sniff = async (blob) => sniffBytes(new Uint8Array(await blob.slice(0, 1024).arrayBuffer()))

// ── output names ─────────────────────────────────────────

test('output filenames get the real extension of the chosen format', () => {
  assert.equal(outputFilename('photo.png', 'jpeg'), 'photo.jpg')
  assert.equal(outputFilename('photo.png', 'webp'), 'photo.webp')
  assert.equal(outputFilename('photo.jpg', 'avif'), 'photo.avif')
  assert.equal(outputFilename('photo.jpeg', 'gif'), 'photo.gif')
  assert.equal(outputFilename('photo.final.v2.png', 'png'.replace('png', 'webp')), 'photo.final.v2.webp')
  assert.equal(outputFilename('no-extension', 'png'), 'no-extension.png')
  assert.equal(outputFilename('UPPER.PNG', 'jpeg'), 'UPPER.jpg')
})

test('converting to the same format never produces the original name', () => {
  assert.equal(outputFilename('photo.png', 'png'), 'photo-converted.png')
  assert.equal(outputFilename('Photo.JPG', 'jpeg'), 'Photo-converted.jpg')
  assert.equal(outputFilename('photo.jpeg', 'jpeg'), 'photo.jpg')
})

// ── single conversions ───────────────────────────────────

test('PNG to JPG: opaque image, quality passed as a fraction, nothing filled', async () => {
  const env = fakeEnv()
  const result = await convertImage(file('a.png'), { format: 'jpeg', quality: 85 }, env)
  assert.equal(await sniff(result.blob), 'jpeg')
  assert.equal(result.blob.type, 'image/jpeg')
  assert.deepEqual([result.width, result.height], [4, 3])
  assert.deepEqual(result.notes, [])
  assert.ok(env.calls.includes('toBlob:image/jpeg:0.85'))
  assert.ok(!env.calls.some((c) => c.startsWith('fillBehind')))
})

test('transparent image to JPG: filled with white by default, and the user is told', async () => {
  const env = fakeEnv({ pixels: (x, y) => (x === 0 ? [0, 0, 0, 0] : [9, 9, 9, 255]) })
  const result = await convertImage(file('a.png'), { format: 'jpeg', quality: 90 }, env)
  assert.ok(env.calls.indexOf('fillBehind:#ffffff') > env.calls.indexOf('draw'))
  assert.ok(env.calls.indexOf('fillBehind:#ffffff') < env.calls.findIndex((c) => c.startsWith('toBlob')))
  assert.deepEqual(result.notes, ["JPG can't store transparency, so transparent areas were filled with white."])
})

test('the background colour can be black', async () => {
  const env = fakeEnv({ pixels: () => [0, 0, 0, 100] })
  const result = await convertImage(file('a.png'), { format: 'jpeg', background: 'black' }, env)
  assert.ok(env.calls.includes(`fillBehind:${BACKGROUNDS.black.css}`))
  assert.match(result.notes[0], /filled with black/)
})

test('transparency is kept (and not mentioned) for formats that can store it', async () => {
  for (const [format, mime] of [['png', 'image/png'], ['webp', 'image/webp'], ['avif', 'image/avif']]) {
    const env = fakeEnv({ pixels: () => [0, 0, 0, 0] })
    const result = await convertImage(file('a.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), { format }, env)
    assert.ok(!env.calls.some((c) => c.startsWith('fillBehind')), format)
    assert.ok(!env.calls.some((c) => c.startsWith('read:')), `${format} needs no pixel scan`)
    assert.equal(await sniff(result.blob), format)
    assert.equal(result.blob.type, mime)
    assert.deepEqual(result.notes, [])
  }
})

test('quality applies only to lossy formats and is clamped', async () => {
  const run = async (format, quality) => {
    const env = fakeEnv()
    await convertImage(file('a.png'), { format, quality }, env)
    return env.calls.find((c) => c.startsWith('toBlob'))
  }
  assert.equal(await run('webp', 40), 'toBlob:image/webp:0.4')
  assert.equal(await run('avif', 60), 'toBlob:image/avif:0.6')
  assert.equal(await run('jpeg', 0), 'toBlob:image/jpeg:0.01')
  assert.equal(await run('jpeg', 500), 'toBlob:image/jpeg:1')
  assert.equal(await run('png', 40), 'toBlob:image/png:undefined')
})

test('same-format conversions are labelled as such', async () => {
  const png = await convertImage(file('a.png'), { format: 'png' }, fakeEnv())
  assert.deepEqual(png.notes, ['This file was already PNG; it was converted again.'])
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])
  const jpeg = await convertImage(file('a.jpg', jpegBytes), { format: 'jpeg', quality: 70 }, fakeEnv())
  assert.deepEqual(jpeg.notes, ['This file was already JPG; it was converted again at quality 70.'])
})

// ── GIF output ───────────────────────────────────────────

test('GIF output is genuinely a GIF, produced by our encoder, with transparency kept', async () => {
  const env = fakeEnv({ width: 4, height: 2, pixels: (x) => (x < 2 ? [0, 0, 0, 0] : [255, 0, 0, 255]) })
  const result = await convertImage(file('a.png'), { format: 'gif' }, env)
  assert.equal(await sniff(result.blob), 'gif')
  assert.equal(result.blob.type, 'image/gif')
  assert.ok(!env.calls.some((c) => c.startsWith('toBlob')), 'browsers cannot encode GIF')
  const gif = readGif(new Uint8Array(await result.blob.arrayBuffer()))
  assert.deepEqual([gif.width, gif.height], [4, 2])
  assert.deepEqual(pixelAt(gif, 0), [0, 0, 0, 0])
  assert.deepEqual(pixelAt(gif, 3), [255, 0, 0, 255])
  assert.deepEqual(result.notes, [])
})

test('GIF output says when soft edges were hardened and when colours were reduced', async () => {
  const soft = await convertImage(file('a.png'), { format: 'gif' }, fakeEnv({ pixels: () => [1, 2, 3, 128] }))
  assert.match(soft.notes.join(' '), /soft edges were hardened/)
  const many = await convertImage(file('a.png'), { format: 'gif' }, fakeEnv({ width: 40, height: 40, pixels: (x, y) => [x * 6, y * 6, (x + y) * 3, 255] }))
  assert.match(many.notes.join(' '), /limited to 256 colours/)
  const few = await convertImage(file('a.png'), { format: 'gif' }, fakeEnv())
  assert.deepEqual(few.notes, [])
})

// ── animation ────────────────────────────────────────────

test('an animated GIF is converted to a still image and the user is told', async () => {
  const still = encodeGif({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) }).bytes
  const start = 13 + 3 * 2 ** ((still[10] & 7) + 1)
  const block = still.subarray(start, still.length - 1)
  const animated = Uint8Array.from([...still.subarray(0, start), ...block, ...block, 0x3b])
  const result = await convertImage(file('spin.gif', animated), { format: 'png' }, fakeEnv())
  assert.equal(result.notes.length, 1)
  assert.match(result.notes[0], /animated GIF/)
  assert.match(result.notes[0], /first frame/)
})

test('animated PNG is reported too, and a still PNG is not', async () => {
  const apng = await convertImage(file('a.png', makeApng()), { format: 'webp' }, fakeEnv())
  assert.match(apng.notes[0], /animated PNG \(APNG\)/)
  const plain = await convertImage(file('b.png'), { format: 'webp' }, fakeEnv())
  assert.deepEqual(plain.notes, [])
})

// ── honesty about formats ────────────────────────────────

test('a file is never labelled with a format the browser did not really produce', async () => {
  // The browser "encodes" AVIF but actually returns a PNG (what canvas.toBlob does when unsupported).
  const env = fakeEnv({ blobFor: () => HEADERS['image/png'] })
  await assert.rejects(convertImage(file('a.png'), { format: 'avif' }, env), (error) => error instanceof ToolError && /can't create AVIF files/.test(error.message))
})

test('formats the browser cannot encode are refused before any work is done', async () => {
  const env = fakeEnv()
  await assert.rejects(convertImage(file('a.png'), { format: 'avif', capabilities: caps({ encode: { avif: false } }) }, env), /can't create AVIF files/)
  assert.deepEqual(env.calls, [])
})

test('unknown output formats are refused', async () => {
  await assert.rejects(convertImage(file('a.png'), { format: 'tiff' }, fakeEnv()), ToolError)
})

// ── failures ─────────────────────────────────────────────

test('a file that cannot be decoded gives a readable message', async () => {
  const env = fakeEnv({ decodeError: new Error('The source image cannot be decoded.') })
  await assert.rejects(convertImage(file('broken.png'), { format: 'jpeg' }, env), (error) => error instanceof ToolError && /“broken.png” couldn't be read as an image/.test(error.message) && !/cannot be decoded/.test(error.message))
})

test('an AVIF the browser cannot open is explained as a browser limitation', async () => {
  const avif = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])
  const env = fakeEnv({ decodeError: new Error('nope') })
  await assert.rejects(
    convertImage(file('photo.avif', avif), { format: 'png', capabilities: caps({ decode: { avif: false } }) }, env),
    /This browser can't open AVIF images, so “photo.avif” can't be converted here/,
  )
})

test('an image too large for the canvas is reported with its size', async () => {
  const env = fakeEnv({ width: 30000, height: 30000, nullBlob: true })
  await assert.rejects(convertImage(file('huge.png'), { format: 'png' }, env), /30000 × 30000 px\) is too large for your browser/)
})

test('a canvas that cannot be created is reported as too large', async () => {
  const env = fakeEnv()
  env.createSurface = () => { throw new Error('canvas') }
  await assert.rejects(convertImage(file('huge.png'), { format: 'png' }, env), /too large/)
})

// ── memory: everything is released ───────────────────────

test('the bitmap and canvas are released after success', async () => {
  const env = fakeEnv()
  await convertImage(file('a.png'), { format: 'png' }, env)
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
  assert.equal(env.calls.filter((c) => c === 'release').length, 1)
})

test('the bitmap is released before encoding starts (so large images are not held twice)', async () => {
  const env = fakeEnv()
  await convertImage(file('a.png'), { format: 'png' }, env)
  assert.ok(env.calls.indexOf('bitmap.close') < env.calls.findIndex((c) => c.startsWith('toBlob')))
})

test('the canvas is released when encoding fails', async () => {
  const env = fakeEnv({ blobFor: () => [1, 2, 3] })
  await assert.rejects(convertImage(file('a.png'), { format: 'webp' }, env))
  assert.equal(env.calls.filter((c) => c === 'release').length, 1)
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
})

test('cancelling mid-way stops work and releases resources', async () => {
  const controller = new AbortController()
  const env = fakeEnv({ onDecode: () => controller.abort() })
  await assert.rejects(convertImage(file('a.png'), { format: 'png', signal: controller.signal }, env), isAbortError)
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
  assert.ok(!env.calls.some((c) => c.startsWith('toBlob')))
})

test('an already-cancelled run does no work at all', async () => {
  const controller = new AbortController()
  controller.abort()
  const env = fakeEnv()
  await assert.rejects(convertImage(file('a.png'), { format: 'png', signal: controller.signal }, env), isAbortError)
  assert.deepEqual(env.calls, [])
})

test('progress goes up and ends at 1', async () => {
  const seen = []
  await convertImage(file('a.png'), { format: 'jpeg', onProgress: (p) => seen.push(p) }, fakeEnv())
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.every((p, i) => i === 0 || p >= seen[i - 1]))
})

// ── batches ──────────────────────────────────────────────

test('a batch keeps going when one file fails, and reports it', async () => {
  const env = fakeEnv()
  const original = env.decode
  env.decode = async (f) => { if (f.name === 'bad.png') throw new Error('x'); return original(f) }
  const files = [file('one.png'), file('bad.png'), file('three.png')]
  const { outputs, failures } = await convertImages(files, { format: 'jpeg' }, env)
  assert.deepEqual(outputs.map((o) => o.name), ['one.jpg', 'three.jpg'])
  assert.equal(failures.length, 1)
  assert.equal(failures[0].file.name, 'bad.png')
  assert.match(failures[0].message, /“bad.png” couldn't be read/)
  assert.equal(outputs[0].source, files[0])
})

test('batch output names are unique and correct', async () => {
  const files = [file('photo.png'), file('photo.jpg'), file('Photo.gif'), file('other.png')]
  const { outputs } = await convertImages(files, { format: 'webp' }, fakeEnv())
  assert.deepEqual(outputs.map((o) => o.name), ['photo.webp', 'photo (2).webp', 'Photo (3).webp', 'other.webp'])
})

test('batch progress covers all files and ends at 1; files are processed one after another', async () => {
  const seen = []
  const env = fakeEnv()
  await convertImages([file('a.png'), file('b.png'), file('c.png')], { format: 'png', onProgress: (p) => seen.push(p) }, env)
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.every((p, i) => i === 0 || p >= seen[i - 1]), seen.join())
  assert.ok(seen.some((p) => p > 0.3 && p < 0.4))
  const order = env.calls.filter((c) => c.startsWith('decode') || c === 'release')
  assert.deepEqual(order, ['decode:a.png', 'release', 'decode:b.png', 'release', 'decode:c.png', 'release'])
  assert.equal(env.calls.filter((c) => c === 'yield').length, 6, 'one before encoding and one after each file')
})

test('cancelling a batch stops it and produces nothing further', async () => {
  const controller = new AbortController()
  const env = fakeEnv({ onDecode: async () => { if (env.calls.filter((c) => c.startsWith('decode')).length === 2) controller.abort() } })
  await assert.rejects(convertImages([file('a.png'), file('b.png'), file('c.png')], { format: 'png', signal: controller.signal }, env), isAbortError)
  assert.equal(env.calls.filter((c) => c.startsWith('decode')).length, 2)
})

test('output sizes are real: each output carries its blob and the original file for comparison', async () => {
  const files = [file('a.png', makePng(3, 3))]
  const { outputs } = await convertImages(files, { format: 'webp' }, fakeEnv())
  assert.equal(outputs[0].blob.size, 12)
  assert.equal(outputs[0].source.size, files[0].size)
})
