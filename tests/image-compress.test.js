import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CLOSE_ENOUGH, MAX_SEARCH_STEPS, MIN_QUALITY, compressImage, compressImages, describeResult, percentText, summariseBatch, targetToBytes,
} from '../src/lib/image/compress.js'
import { PRESETS, buildCompressFields, matchPreset } from '../src/lib/image/compress-settings.js'
import { detectMetadata, metadataNote } from '../src/lib/image/metadata.js'
import { ToolError, isAbortError } from '../src/utils/errors.js'
import { caps, fakeEnv, HEADERS, sniffBlob as sniff } from './helpers/fake-image-env.js'
import { decodePng } from './helpers/png-decode.js'
import { makePng } from './helpers/png.js'

// A fake browser whose "encoder" makes files whose size follows the quality: size = base + 100 * quality.
function sizedEnv({ base = 1000, perPoint = 100, ...options } = {}) {
  const env = fakeEnv(options)
  env.trials = []
  const create = env.createSurface
  env.createSurface = (w, h, o) => {
    const surface = create(w, h, o)
    surface.toBlob = async (mime, quality) => {
      const percent = quality === undefined ? 100 : Math.round(quality * 100)
      env.trials.push({ mime, percent })
      env.calls.push(`toBlob:${mime}:${quality}`)
      const header = HEADERS[mime]
      const size = base + perPoint * percent
      return new Blob([Uint8Array.from([...header, ...new Uint8Array(size - header.length)])], { type: mime })
    }
    return surface
  }
  return env
}

// Input files: real bytes up front (so type sniffing works), padded to an exact size.
const padded = (name, head, size) => new File([Uint8Array.from([...head, ...new Uint8Array(Math.max(0, size - head.length))])], name)
const jpg = (name, size) => padded(name, HEADERS['image/jpeg'], size)
const webp = (name, size) => padded(name, HEADERS['image/webp'], size)
const png = (name, size = 0) => {
  const real = makePng(2, 2)
  return new File([real, new Uint8Array(Math.max(0, size - real.length))], name)
}
const base = { capabilities: caps() }

// ── quality mode ────────────────────────────────────────

test('quality mode: JPG is encoded at that quality, and smaller is reported as compressed with the saving', async () => {
  const env = sizedEnv()
  const result = await compressImage(jpg('a.jpg', 20000), { ...base, mode: 'quality', quality: 70 }, env)
  assert.equal(result.outcome, 'compressed')
  assert.equal(result.kept, false)
  assert.equal(result.format, 'jpeg')
  assert.equal(await sniff(result.blob), 'jpeg')
  assert.deepEqual(env.trials, [{ mime: 'image/jpeg', percent: 70 }])
  assert.equal(result.candidateSize, 1000 + 7000)
  assert.equal(result.savedBytes, 20000 - 8000)
  assert.equal(result.quality, 70)
})

test('quality mode: the same quality gives a different size per format (the scale is per format, not shared)', async () => {
  const env = sizedEnv({ perPoint: 100 })
  await compressImage(jpg('a.jpg', 20000), { ...base, quality: 80 }, env)
  await compressImage(webp('a.webp', 20000), { ...base, quality: 80 }, env)
  assert.deepEqual(env.trials.map((t) => t.mime), ['image/jpeg', 'image/webp'])
  const fields = Object.fromEntries(buildCompressFields(caps()).map((f) => [f.id, f]))
  assert.match(fields.quality.help({ format: 'original' }), /own scale/)
})

test('format "original": PNG, JPG and WebP stay what they are; GIF is saved as PNG and says so', async () => {
  for (const [file, mime] of [[jpg('a.jpg', 20000), 'jpeg'], [webp('a.webp', 20000), 'webp']]) {
    const result = await compressImage(file, { ...base, quality: 50 }, sizedEnv())
    assert.equal(result.format, mime)
    assert.equal(await sniff(result.blob), mime)
  }
  const gif = padded('a.gif', [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0], 40000)
  const result = await compressImage(gif, { ...base, quality: 50 }, fakeEnv({ width: 4, height: 3 }))
  assert.equal(result.format, 'png')
  assert.ok(result.notes.some((n) => /saved as PNG/.test(n)))
})

test('choosing a format the browser cannot make fails at once, before decoding', async () => {
  const env = sizedEnv()
  const noWebp = caps({ encode: { webp: false } })
  await assert.rejects(compressImage(jpg('a.jpg', 9000), { capabilities: noWebp, format: 'webp' }, env), (e) => e instanceof ToolError && /can't create WebP/.test(e.message))
  assert.deepEqual(env.calls, [])
})

test('format verification: a browser that returns another format is an error, never a mislabelled file', async () => {
  const env = fakeEnv({ blobFor: () => HEADERS['image/png'] })
  await assert.rejects(compressImage(jpg('a.jpg', 9000), { ...base, format: 'webp', quality: 50 }, env), (e) => e instanceof ToolError && /can't create WebP/.test(e.message))
})

test('JPG output fills transparency and says so', async () => {
  const env = sizedEnv({ pixels: () => [0, 0, 0, 0] })
  const result = await compressImage(png('logo.png', 30000), { ...base, format: 'jpeg', quality: 50, background: 'black' }, env)
  assert.match(result.notes.join(' '), /filled with black/)
  assert.ok(env.calls.includes('fillBehind:#000000'))
})

// ── safeguards: unchanged / larger ──────────────────────

test('larger than the original: the original File itself is returned, and the result says so', async () => {
  const env = sizedEnv()
  const original = jpg('tight.jpg', 3000)
  const result = await compressImage(original, { ...base, quality: 90 }, env) // would be 10000 bytes
  assert.equal(result.outcome, 'larger')
  assert.equal(result.kept, true)
  assert.equal(result.blob, original, 'no copy')
  assert.equal(result.savedBytes, 0)
  assert.equal(result.candidateSize, 10000)
  const described = describeResult(result, { mode: 'quality' })
  assert.equal(described.status.label, 'Original kept')
  assert.equal(described.status.kind, 'warning')
  assert.match(described.details[0], /would have made this 6\.8 KB larger \(233%\), so the original was kept/)
})

test('exactly the same size: unchanged, original kept', async () => {
  const result = await compressImage(jpg('same.jpg', 8000), { ...base, quality: 70 }, sizedEnv())
  assert.equal(result.outcome, 'unchanged')
  assert.equal(result.kept, true)
  assert.equal(describeResult(result, { mode: 'quality' }).status.label, 'Unchanged')
})

test('compressed, larger and unchanged are three different statuses with different labels', () => {
  const labels = ['compressed', 'larger', 'unchanged', 'target-missed'].map((outcome) => describeResult({ outcome, originalSize: 100, candidateSize: 90, savedBytes: 10, quality: 5 }, { mode: 'quality' }).status.label)
  assert.equal(new Set(labels).size, 4)
})

// ── target size ─────────────────────────────────────────

test('target size: finds the highest quality that fits, close to the target, in few encodes', async () => {
  const env = sizedEnv() // size = 1000 + 100 * quality
  const result = await compressImage(jpg('big.jpg', 50000), { ...base, mode: 'target', targetBytes: 6000 }, env)
  assert.equal(result.outcome, 'compressed')
  assert.ok(result.quality >= 47 && result.quality <= 50, `quality ${result.quality}`) // 50 would be exactly 6000; within 5% is accepted
  assert.ok(result.candidateSize <= 6000 && result.candidateSize >= 6000 * CLOSE_ENOUGH)
  assert.ok(env.trials.length <= MAX_SEARCH_STEPS)
  assert.equal(env.calls.filter((c) => c.startsWith('decode:')).length, 1, 'decoded once, every trial reuses the surface')
  assert.equal(env.surfaces.length, 1)
})

test('target size: never over the target when it can be met, and as close as the search gets', async () => {
  for (const target of [2000, 3333, 4500, 7777, 10000, 10900]) {
    const env = sizedEnv()
    const result = await compressImage(jpg('b.jpg', 60000), { ...base, mode: 'target', targetBytes: target }, env)
    assert.ok(result.candidateSize <= target, `${target}: ${result.candidateSize}`)
    assert.ok(result.candidateSize >= target - 100 || result.candidateSize >= target * CLOSE_ENOUGH, `${target}: ${result.candidateSize} is close`)
    assert.ok(env.trials.length <= MAX_SEARCH_STEPS)
  }
})

test('target size: a target that cannot be reached is reported, with the smallest result', async () => {
  const env = sizedEnv({ base: 4000, perPoint: 100 }) // smallest possible: 4000 + 5 * 100 = 4500
  const result = await compressImage(jpg('c.jpg', 30000), { ...base, mode: 'target', targetBytes: 1000 }, env)
  assert.equal(result.outcome, 'target-missed')
  assert.equal(result.candidateSize, 4500)
  assert.equal(result.quality, MIN_QUALITY)
  assert.equal(result.kept, false)
  const described = describeResult(result, { mode: 'target', targetBytes: 1000 })
  assert.equal(described.status.label, 'Target not reached')
  assert.match(described.details.join(' '), /target was not reached/)
})

test('target size: a missed target that is also larger than the original keeps the original', async () => {
  const env = sizedEnv({ base: 9000, perPoint: 100 })
  const original = jpg('d.jpg', 5000)
  const result = await compressImage(original, { ...base, mode: 'target', targetBytes: 1000 }, env)
  assert.equal(result.outcome, 'larger')
  assert.equal(result.blob, original)
  assert.match(result.notes.join(' '), /could not be reached/)
})

test('target size: a file already under the target is left alone without decoding anything', async () => {
  const env = sizedEnv()
  const original = jpg('small.jpg', 4000)
  const result = await compressImage(original, { ...base, mode: 'target', targetBytes: 5000 }, env)
  assert.equal(result.outcome, 'unchanged')
  assert.equal(result.blob, original)
  assert.deepEqual(env.calls, [])
  assert.match(result.notes[0], /already 3\.9 KB, under the 4\.9 KB target/)
})

test('target size: an invalid target is refused', async () => {
  for (const targetBytes of [0, -5, null, NaN]) {
    await assert.rejects(compressImage(jpg('a.jpg', 9000), { ...base, mode: 'target', targetBytes }, sizedEnv()), ToolError)
  }
})

test('target units: KB and MB convert with 1024', () => {
  assert.equal(targetToBytes(500, 'KB'), 512000)
  assert.equal(targetToBytes(1.5, 'MB'), 1572864)
})

// ── PNG ─────────────────────────────────────────────────

const photoPixels = (x, y) => [(x * 7) % 256, (y * 13) % 256, (x * y) % 256, 255]

test('PNG: never gets a quality setting; the result is a real PNG with exactly the same pixels', async () => {
  const env = sizedEnv({ width: 60, height: 40, pixels: photoPixels })
  const big = png('shot.png', 40000)
  const result = await compressImage(big, { ...base, quality: 10 }, env)
  assert.equal(result.format, 'png')
  assert.equal(await sniff(result.blob), 'png')
  assert.ok(!env.calls.some((c) => c.startsWith('toBlob')), 'the browser encoder is not used for PNG')
  assert.equal(result.quality, null)
  assert.ok(result.blob.size < 40000)
  const decoded = await decodePng(result.blob)
  for (let y = 0; y < 40; y++) for (let x = 0; x < 60; x++) {
    assert.deepEqual([...decoded.rgba.subarray((y * 60 + x) * 4, (y * 60 + x) * 4 + 4)], photoPixels(x, y))
  }
})

test('PNG: transparency is preserved exactly, and nothing is reduced unless asked', async () => {
  const pixels = (x, y) => [x * 4, y * 5, 90, x < 10 ? 0 : x < 20 ? 128 : 255]
  const env = sizedEnv({ width: 50, height: 20, pixels })
  const result = await compressImage(png('alpha.png', 50000), base, env)
  const decoded = await decodePng(result.blob)
  assert.ok(!result.notes.some((n) => /Colours were reduced/.test(n)))
  for (let y = 0; y < 20; y++) for (let x = 0; x < 50; x++) {
    assert.deepEqual([...decoded.rgba.subarray((y * 50 + x) * 4, (y * 50 + x) * 4 + 4)], pixels(x, y))
  }
})

test('PNG: a PNG that cannot be made smaller keeps the original', async () => {
  const env = sizedEnv({ width: 60, height: 40, pixels: photoPixels })
  const original = png('tiny.png') // about 70 bytes: nothing we write can beat that
  const result = await compressImage(original, base, env)
  assert.equal(result.kept, true)
  assert.equal(result.blob, original)
  assert.ok(['larger', 'unchanged'].includes(result.outcome))
})

test('PNG: colour reduction is explicit, labelled lossy, and reports the palette', async () => {
  let seed = 9
  const noise = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) >>> 26)
  const pixels = (x, y) => [x * 2 + noise(), y * 3 + noise(), x + y + noise(), 255]
  const plain = await compressImage(png('p.png', 90000), base, sizedEnv({ width: 90, height: 90, pixels }))
  const reduced = await compressImage(png('p.png', 90000), { ...base, reduceColours: true, paletteSize: 16 }, sizedEnv({ width: 90, height: 90, pixels }))
  assert.ok(reduced.candidateSize < plain.candidateSize)
  assert.match(reduced.notes.join(' '), /Colours were reduced to 16 \(lossy\)/)
  assert.ok(!plain.notes.join(' ').includes('reduced'))
})

test('PNG: reducing colours never makes the file bigger than keeping them', async () => {
  // A smooth gradient compresses very well in full colour; a 16-colour palette of it does not.
  const pixels = (x, y) => [x * 2, y * 2, (x + y), 255]
  const result = await compressImage(png('smooth.png', 90000), { ...base, reduceColours: true, paletteSize: 16 }, sizedEnv({ width: 120, height: 100, pixels }))
  const plain = await compressImage(png('smooth.png', 90000), base, sizedEnv({ width: 120, height: 100, pixels }))
  assert.equal(result.candidateSize, plain.candidateSize)
  assert.match(result.notes.join(' '), /would not have made this file smaller, so all colours were kept/)
  assert.ok(!result.notes.join(' ').includes('Colours were reduced'))
})

test('PNG: soft transparency is never reduced, and the user is told', async () => {
  const pixels = (x, y) => [x * 3, y * 3, 50, x % 2 ? 120 : 255]
  const result = await compressImage(png('soft.png', 90000), { ...base, reduceColours: true, paletteSize: 16 }, sizedEnv({ width: 90, height: 90, pixels }))
  assert.match(result.notes.join(' '), /skipped because this image has soft/)
  assert.ok(!result.notes.join(' ').includes('Colours were reduced'))
})

test('PNG with a target size: says honestly that a target cannot be aimed at', async () => {
  const env = sizedEnv({ width: 60, height: 40, pixels: photoPixels })
  const result = await compressImage(png('t.png', 60000), { ...base, mode: 'target', targetBytes: 100 }, env)
  assert.equal(result.outcome, 'target-missed')
  assert.match(result.notes.join(' '), /PNG is lossless and has no quality setting/)
  assert.ok(!env.calls.some((c) => c.startsWith('toBlob')))
})

test('PNG without deflate support falls back to the browser encoder, and says so', async () => {
  const env = sizedEnv({ width: 20, height: 20 })
  env.createDeflate = () => null
  const result = await compressImage(png('f.png', 50000), base, env)
  assert.equal(await sniff(result.blob), 'png')
  assert.ok(env.calls.some((c) => c.startsWith('toBlob:image/png')))
  assert.match(result.notes.join(' '), /cannot optimise PNG files further/)
})

// ── safeguards: resources, large images, failures ───────

test('resources are released after success, and after failure', async () => {
  const env = sizedEnv()
  await compressImage(jpg('a.jpg', 20000), { ...base, quality: 50 }, env)
  assert.ok(env.surfaces.every((s) => s.released))
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
  const failing = fakeEnv({ blobFor: () => HEADERS['image/png'] })
  await assert.rejects(compressImage(jpg('a.jpg', 20000), { ...base, format: 'webp' }, failing))
  assert.ok(failing.surfaces.every((s) => s.released))
})

test('a canvas the browser refuses is reported as too large for this browser, not a crash', async () => {
  const env = fakeEnv({ surfaceError: new Error('Canvas too large') })
  await assert.rejects(compressImage(jpg('huge.jpg', 9000), { ...base, quality: 50 }, env), (e) => e instanceof ToolError && /too large/i.test(e.message))
})

test('an unreadable file is a readable error naming the file', async () => {
  await assert.rejects(compressImage(jpg('broken.jpg', 9000), { ...base, quality: 50 }, fakeEnv({ decodeError: new Error('x') })), (e) => e instanceof ToolError && /broken\.jpg/.test(e.message))
})

test('cancelling mid-way (during the target search) stops it and releases everything', async () => {
  const controller = new AbortController()
  const env = sizedEnv()
  const original = env.createSurface
  env.createSurface = (w, h, o) => {
    const surface = original(w, h, o)
    const toBlob = surface.toBlob
    surface.toBlob = async (...args) => {
      if (env.trials.length === 2) controller.abort()
      return toBlob(...args)
    }
    return surface
  }
  await assert.rejects(compressImage(jpg('a.jpg', 90000), { ...base, mode: 'target', targetBytes: 3000, signal: controller.signal }, env), isAbortError)
  assert.ok(env.trials.length <= 3)
  assert.ok(env.surfaces.every((s) => s.released))
})

test('progress rises to 1 in quality, target and PNG modes', async () => {
  for (const [file, options, env] of [
    [jpg('a.jpg', 20000), { quality: 50 }, sizedEnv()],
    [jpg('a.jpg', 50000), { mode: 'target', targetBytes: 5000 }, sizedEnv()],
    [png('a.png', 30000), {}, sizedEnv({ width: 30, height: 30, pixels: photoPixels })],
  ]) {
    const seen = []
    await compressImage(file, { ...base, ...options, onProgress: (p) => seen.push(p) }, env)
    assert.equal(seen.at(-1), 1)
    assert.ok(seen.every((p, i) => i === 0 || p >= seen[i - 1] - 1e-9), seen.join())
  }
})

// ── batches ─────────────────────────────────────────────

test('batch: sequential, names show what happened, extensions are real, names are unique', async () => {
  const env = sizedEnv()
  const files = [jpg('photo.jpg', 20000), webp('photo.webp', 20000), jpg('photo.jpg', 20000), jpg('tight.jpg', 2000)]
  const { outputs, failures } = await compressImages(files, { ...base, quality: 50 }, env)
  assert.equal(failures.length, 0)
  assert.deepEqual(outputs.map((o) => o.name), ['photo-compressed.jpg', 'photo-compressed.webp', 'photo-compressed (2).jpg', 'tight.jpg'])
  assert.deepEqual(outputs.map((o) => o.outcome), ['compressed', 'compressed', 'compressed', 'larger'])
  assert.equal(outputs[3].blob, files[3], 'the kept original is the same file')
  const order = env.calls.filter((c) => c.startsWith('decode:')).map((c) => c.slice(7))
  assert.deepEqual(order, ['photo.jpg', 'photo.webp', 'photo.jpg', 'tight.jpg'])
  let live = 0
  let peak = 0
  for (const call of env.calls) {
    if (call.startsWith('surface:')) peak = Math.max(peak, ++live)
    if (call === 'release') live--
  }
  assert.equal(peak, 1)
  assert.equal(live, 0)
})

test('batch: a compressed file never has the same name as its original', async () => {
  const { outputs } = await compressImages([jpg('a.jpg', 20000)], { ...base, quality: 50 }, sizedEnv())
  assert.notEqual(outputs[0].name, 'a.jpg')
})

test('batch: a failing file is isolated and reported, the rest continue', async () => {
  const env = sizedEnv()
  const decode = env.decode
  env.decode = async (f) => { if (f.name === 'bad.jpg') throw new Error('x'); return decode(f) }
  const { outputs, failures } = await compressImages([jpg('a.jpg', 20000), jpg('bad.jpg', 20000), jpg('c.jpg', 20000)], { ...base, quality: 50 }, env)
  assert.deepEqual(outputs.map((o) => o.name), ['a-compressed.jpg', 'c-compressed.jpg'])
  assert.deepEqual(failures.map((f) => f.file.name), ['bad.jpg'])
})

test('batch: cancelling stops it and produces nothing further', async () => {
  const controller = new AbortController()
  const env = sizedEnv({ onDecode: () => {} })
  const decode = env.decode
  env.decode = async (f) => { if (f.name === 'b.jpg') controller.abort(); return decode(f) }
  await assert.rejects(compressImages([jpg('a.jpg', 20000), jpg('b.jpg', 20000), jpg('c.jpg', 20000)], { ...base, quality: 50, signal: controller.signal }, env), isAbortError)
  assert.ok(!env.calls.includes('decode:c.jpg'))
  assert.ok(env.surfaces.every((s) => s.released))
})

test('batch summary: totals, saving, and how each file came out', async () => {
  const { outputs } = await compressImages([jpg('a.jpg', 20000), jpg('b.jpg', 20000), jpg('tight.jpg', 2000)], { ...base, quality: 50 }, sizedEnv())
  // 6000 + 6000 + 2000 kept = 14000 of 42000
  assert.equal(summariseBatch(outputs), '3 files ready · 41 KB → 14 KB · saved 27 KB (67%) · 2 compressed, 1 kept as the original')
  assert.match(summariseBatch([{ outcome: 'unchanged', originalSize: 100, blob: { size: 100 } }]), /nothing saved/)
  const missed = summariseBatch([{ outcome: 'target-missed', originalSize: 1000, blob: { size: 800 } }])
  assert.match(missed, /1 missed the target/)
})

test('batch: progress covers the whole list', async () => {
  const seen = []
  await compressImages([jpg('a.jpg', 20000), jpg('b.jpg', 20000)], { ...base, quality: 50, onProgress: (p) => seen.push(p) }, sizedEnv())
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.some((p) => p > 0 && p < 1))
})

test('percentText', () => {
  assert.equal(percentText(50, 100), '50%')
  assert.equal(percentText(1, 100), '1.0%')
  assert.equal(percentText(0, 100), '0%')
  assert.equal(percentText(5, 0), '0%')
})

// ── presets and settings ────────────────────────────────

test('presets are real, distinct bundles of settings and are recognised again', () => {
  assert.ok(PRESETS.light.quality > PRESETS.balanced.quality && PRESETS.balanced.quality > PRESETS.strong.quality)
  assert.equal(PRESETS.light.reduceColours, false)
  assert.equal(PRESETS.balanced.reduceColours, false)
  assert.equal(PRESETS.strong.reduceColours, true, 'only Strong reduces PNG colours')
  for (const id of Object.keys(PRESETS)) assert.equal(matchPreset(PRESETS[id]), id)
  assert.equal(matchPreset({ quality: 73, reduceColours: false, paletteSize: '256' }), 'custom')
  assert.equal(matchPreset({ quality: 60, reduceColours: true, paletteSize: '64' }), 'custom')
})

test('settings: fields shown per mode and format, with honest help', () => {
  const fields = Object.fromEntries(buildCompressFields(caps()).map((f) => [f.id, f]))
  const v = { mode: 'quality', format: 'original', reduceColours: false, targetUnit: 'KB', preset: 'balanced' }
  assert.equal(fields.quality.showWhen(v), true)
  assert.equal(fields.quality.showWhen({ ...v, format: 'png' }), false, 'no fake quality slider for PNG')
  assert.equal(fields.quality.showWhen({ ...v, mode: 'target' }), false)
  assert.equal(fields.preset.showWhen({ ...v, mode: 'target' }), false)
  assert.equal(fields.targetSize.showWhen({ ...v, mode: 'target' }), true)
  assert.equal(fields.reduceColours.showWhen({ ...v, format: 'jpeg' }), false)
  assert.equal(fields.reduceColours.showWhen({ ...v, format: 'png' }), true)
  assert.equal(fields.paletteSize.showWhen({ ...v, reduceColours: true }), true)
  assert.match(fields.reduceColours.help, /lossy/)
  assert.match(fields.format.help({ format: 'png' }), /no quality setting/)
  assert.deepEqual(fields.format.options.map((o) => o.value), ['original', 'png', 'jpeg', 'webp'])
  assert.deepEqual(buildCompressFields(caps({ encode: { webp: false } })).find((f) => f.id === 'format').options.map((o) => o.value), ['original', 'png', 'jpeg'])
})

test('settings: target size validation', () => {
  const { validate } = buildCompressFields(caps()).find((f) => f.id === 'targetSize')
  assert.match(validate(0.5, { targetUnit: 'KB' }), /at least 1 KB/)
  assert.equal(validate(1, { targetUnit: 'KB' }), '')
  assert.equal(validate(0.5, { targetUnit: 'MB' }), '')
  assert.match(validate(2000, { targetUnit: 'MB' }), /1 GB or less/)
})

// ── metadata ────────────────────────────────────────────

const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const ascii = (s) => [...s].map((c) => c.charCodeAt(0))
const pngChunk = (type, data = []) => [...u32(data.length), ...ascii(type), ...data, 0, 0, 0, 0]
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const ihdr = pngChunk('IHDR', [...u32(2), ...u32(2), 8, 2, 0, 0, 0])
const asFile = (name, bytes) => new File([Uint8Array.from(bytes)], name)

test('metadata: PNG colour profile and text are detected, a plain PNG reports nothing', async () => {
  assert.deepEqual(await detectMetadata(asFile('a.png', [...PNG_SIG, ...ihdr, ...pngChunk('IDAT', [1]), ...pngChunk('IEND')])), { profile: false, details: false })
  assert.deepEqual(await detectMetadata(asFile('a.png', [...PNG_SIG, ...ihdr, ...pngChunk('iCCP', [1, 2]), ...pngChunk('tEXt', [1]), ...pngChunk('IDAT', [1])])), { profile: true, details: true })
})

test('metadata: JPEG EXIF and ICC profile segments are detected, and the scan stops the search', async () => {
  const segment = (marker, body) => [0xff, marker, ...[(body.length + 2) >> 8, (body.length + 2) & 255], ...body]
  const exif = segment(0xe1, [...ascii('Exif'), 0, 0, 1, 2])
  const icc = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1])
  assert.deepEqual(await detectMetadata(asFile('a.jpg', [0xff, 0xd8, ...exif, 0xff, 0xda, 0, 2])), { profile: false, details: true })
  assert.deepEqual(await detectMetadata(asFile('a.jpg', [0xff, 0xd8, ...icc, ...exif, 0xff, 0xda, 0, 2])), { profile: true, details: true })
  assert.deepEqual(await detectMetadata(asFile('a.jpg', [0xff, 0xd8, 0xff, 0xda, 0, 2, ...exif])), { profile: false, details: false })
})

test('metadata: WebP ICCP and EXIF chunks are detected', async () => {
  const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]
  const chunk = (type, data) => [...ascii(type), ...le32(data.length), ...data, ...(data.length & 1 ? [0] : [])]
  const riff = (chunks) => [...ascii('RIFF'), ...le32(chunks.length + 4), ...ascii('WEBP'), ...chunks]
  assert.deepEqual(await detectMetadata(asFile('a.webp', riff([...chunk('VP8 ', [1, 2, 3, 4])]))), { profile: false, details: false })
  assert.deepEqual(await detectMetadata(asFile('a.webp', riff([...chunk('VP8X', new Array(10).fill(0)), ...chunk('ICCP', [1, 2]), ...chunk('EXIF', [1])]))), { profile: true, details: true })
})

test('metadata: damaged or unknown files report nothing instead of guessing', async () => {
  assert.deepEqual(await detectMetadata(asFile('x.png', [...PNG_SIG, 0, 0])), { profile: false, details: false })
  assert.deepEqual(await detectMetadata(asFile('x.bin', [1, 2, 3])), { profile: false, details: false })
})

test('metadata notes are only produced for what was found, and a compressed result carries them', async () => {
  assert.equal(metadataNote({ profile: false, details: false }), null)
  assert.match(metadataNote({ profile: true, details: false }), /colour profile .* not copied/)
  assert.match(metadataNote({ profile: false, details: true }), /EXIF, text or location/)
  const withProfile = new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xe2, 0, 16, ...ascii('ICC_PROFILE'), 0, 0xff, 0xda, 0, 2, ...new Array(20000).fill(0)])], 'p.jpg')
  const result = await compressImage(withProfile, { ...base, quality: 50 }, sizedEnv())
  assert.match(result.notes.join(' '), /colour profile/)
  const without = await compressImage(jpg('q.jpg', 20000), { ...base, quality: 50 }, sizedEnv())
  assert.ok(!without.notes.join(' ').includes('profile'))
})
