import test from 'node:test'
import assert from 'node:assert/strict'
import { BACKGROUNDS, animationNote, decodeToSurface, encodeSurface, resolveOutputFormat } from '../src/lib/image/pipeline.js'
import * as convertModule from '../src/lib/image/convert.js'
import { ToolError, isAbortError } from '../src/utils/errors.js'
import { caps, fakeEnv, file, readsOf, sniffBlob } from './helpers/fake-image-env.js'
import { readGif, pixelAt } from './helpers/gif-reader.js'
import { makeApng, makePng } from './helpers/png.js'

const png = (name = 'a.png') => file(name, makePng(2, 2))
const released = (env) => env.calls.filter((c) => c === 'release').length
const closed = (env) => env.calls.filter((c) => c === 'bitmap.close').length

// ── decodeToSurface ──────────────────────────────────────

test('decode: returns a surface the size of the image, with the bitmap already released', async () => {
  const env = fakeEnv({ width: 5, height: 4 })
  const decoded = await decodeToSurface(png(), env)
  assert.deepEqual([decoded.width, decoded.height, decoded.sourceWidth, decoded.sourceHeight], [5, 4, 5, 4])
  assert.deepEqual([decoded.surface.width, decoded.surface.height], [5, 4])
  assert.equal(decoded.type, 'png')
  assert.equal(decoded.animated, false)
  assert.deepEqual(decoded.notes, [])
  assert.equal(closed(env), 1, 'the bitmap is closed once it has been drawn')
  assert.equal(released(env), 0, 'the surface now belongs to the caller')
  assert.deepEqual(env.surfaces[0].draws.map((d) => [d.kind, d.region]), [['image', undefined]], 'drawn plainly, as before')
  decoded.release()
  assert.equal(released(env), 1)
})

test('decode: an explicit size makes a surface of that size and the image fills it', async () => {
  const env = fakeEnv({ width: 40, height: 30 })
  const decoded = await decodeToSurface(png(), env, { size: { width: 10, height: 6 } })
  assert.deepEqual([decoded.width, decoded.height], [10, 6])
  assert.deepEqual([decoded.sourceWidth, decoded.sourceHeight], [40, 30])
  assert.deepEqual(env.surfaces[0].draws[0].region, { dw: 10, dh: 6 })
  decoded.release()
})

test('decode: a source region is passed on, and can be combined with a size', async () => {
  const env = fakeEnv({ width: 40, height: 30 })
  const region = { sx: 10, sy: 5, sw: 20, sh: 20 }
  const plain = await decodeToSurface(png(), env, { region })
  assert.deepEqual(env.surfaces[0].draws[0].region, region)
  const sized = await decodeToSurface(png(), env, { region, size: { width: 8, height: 8 } })
  assert.deepEqual(env.surfaces[1].draws[0].region, { dw: 8, dh: 8, ...region })
  plain.release()
  sized.release()
})

test('decode: animated files say that only the first frame is used', async () => {
  const apng = makeApng(2, 2, 2)
  const decoded = await decodeToSurface(file('spin.png', apng), fakeEnv())
  assert.equal(decoded.animated, true)
  assert.deepEqual(decoded.notes, [animationNote('png')])
  decoded.release()
})

test('decode: unreadable files give a readable message and leave nothing behind', async () => {
  const env = fakeEnv({ decodeError: new Error('x') })
  await assert.rejects(decodeToSurface(png('broken.png'), env), (e) => e instanceof ToolError && /“broken.png” couldn't be read as an image/.test(e.message))
  assert.equal(released(env), 0)
  const avif = file('p.avif', new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]))
  await assert.rejects(decodeToSurface(avif, fakeEnv({ decodeError: new Error('x') }), { capabilities: caps({ decode: { avif: false } }) }), /This browser can't open AVIF images/)
})

test('decode: an image of zero size is refused', async () => {
  await assert.rejects(decodeToSurface(png(), fakeEnv({ width: 0, height: 0 })), ToolError)
})

test('decode: a surface that cannot be created or drawn is reported as too large, and released', async () => {
  const cannotCreate = fakeEnv({ width: 30000, height: 20000, surfaceError: new Error('canvas') })
  await assert.rejects(decodeToSurface(png(), cannotCreate), /30000 × 20000 px\) is too large for your browser/)
  assert.equal(closed(cannotCreate), 1)

  const env = fakeEnv()
  const create = env.createSurface
  env.createSurface = (w, h) => {
    const surface = create(w, h)
    surface.drawImage = () => { throw new Error('draw failed') }
    return surface
  }
  await assert.rejects(decodeToSurface(png(), env), /too large/)
  assert.equal(released(env), 1, 'the half-made surface is released')
  assert.equal(closed(env), 1)
})

test('decode: cancelling releases everything and hands back nothing', async () => {
  const controller = new AbortController()
  const env = fakeEnv({ onDecode: () => controller.abort() })
  await assert.rejects(decodeToSurface(png(), env, { signal: controller.signal }), isAbortError)
  assert.equal(closed(env), 1)
  assert.equal(env.surfaces.length, 0)

  // Cancelled after drawing: the surface made so far is released by the stage.
  const late = new AbortController()
  const env2 = fakeEnv()
  const create = env2.createSurface
  env2.createSurface = (w, h) => {
    const surface = create(w, h)
    const draw = surface.drawImage
    surface.drawImage = (...args) => { draw(...args); late.abort() }
    return surface
  }
  await assert.rejects(decodeToSurface(png(), env2, { signal: late.signal }), isAbortError)
  assert.equal(released(env2), 1)
  assert.equal(closed(env2), 1)

  const done = new AbortController()
  done.abort()
  const env3 = fakeEnv()
  await assert.rejects(decodeToSurface(png(), env3, { signal: done.signal }), isAbortError)
  assert.deepEqual(env3.calls, [])
})

test('decode: progress goes from 0 to 1', async () => {
  const seen = []
  const decoded = await decodeToSurface(png(), fakeEnv(), { onProgress: (p) => seen.push(p) })
  assert.deepEqual(seen, [0, 0.5, 1])
  decoded.release()
})

// ── encodeSurface ────────────────────────────────────────

const surfaceOf = async (env, name = 'a.png') => decodeToSurface(png(name), env)

test('encode: each browser-encoded format goes through toBlob with its own mime type and a quality fraction', async () => {
  const env = fakeEnv()
  const decoded = await surfaceOf(env)
  for (const [format, mime, quality] of [['png', 'image/png', undefined], ['jpeg', 'image/jpeg', 0.7], ['webp', 'image/webp', 0.7], ['avif', 'image/avif', 0.7]]) {
    const out = await encodeSurface(decoded.surface, { format, quality: 70 }, env)
    assert.equal(await sniffBlob(out.blob), format)
    assert.ok(env.calls.includes(`toBlob:${mime}:${quality}`), `${format}: ${env.calls.filter((c) => c.startsWith('toBlob'))}`)
    assert.deepEqual([out.width, out.height], [4, 3])
  }
  decoded.release()
})

test('encode: the same surface can be encoded more than once, and is never released by the encoder', async () => {
  const env = fakeEnv()
  const decoded = await surfaceOf(env)
  await encodeSurface(decoded.surface, { format: 'webp' }, env)
  await encodeSurface(decoded.surface, { format: 'png' }, env)
  assert.equal(released(env), 0)
  decoded.release()
  assert.equal(released(env), 1)
})

test('encode: quality is clamped and ignored for lossless formats', async () => {
  const env = fakeEnv()
  const decoded = await surfaceOf(env)
  await encodeSurface(decoded.surface, { format: 'jpeg', quality: 500 }, env)
  await encodeSurface(decoded.surface, { format: 'jpeg', quality: -5 }, env)
  await encodeSurface(decoded.surface, { format: 'png', quality: 10 }, env)
  assert.deepEqual(env.calls.filter((c) => c.startsWith('toBlob')), ['toBlob:image/jpeg:1', 'toBlob:image/jpeg:0.01', 'toBlob:image/png:undefined'])
  decoded.release()
})

test('encode: formats that store transparency fully are not scanned for it', async () => {
  for (const format of ['png', 'webp', 'avif']) {
    const env = fakeEnv({ pixels: () => [0, 0, 0, 0] })
    const decoded = await surfaceOf(env)
    const out = await encodeSurface(decoded.surface, { format }, env)
    assert.equal(readsOf(env).length, 0, format)
    assert.deepEqual(out.notes, [])
    decoded.release()
  }
})

test('encode: JPG fills transparent areas with the chosen colour, and only says so when there was transparency', async () => {
  const transparent = fakeEnv({ pixels: (x) => (x === 0 ? [0, 0, 0, 0] : [9, 9, 9, 255]) })
  const t = await surfaceOf(transparent)
  const black = await encodeSurface(t.surface, { format: 'jpeg', background: 'black' }, transparent)
  assert.ok(transparent.calls.includes(`fillBehind:${BACKGROUNDS.black.css}`))
  assert.deepEqual(black.notes, ["JPG can't store transparency, so transparent areas were filled with black."])
  const white = await encodeSurface(t.surface, { format: 'jpeg' }, transparent)
  assert.ok(transparent.calls.includes('fillBehind:#ffffff'), 'white is the default')
  assert.match(white.notes[0], /filled with white/)
  assert.ok(transparent.calls.indexOf('fillBehind:#ffffff') < transparent.calls.findIndex((c, i) => i > transparent.calls.indexOf('fillBehind:#ffffff') && c.startsWith('toBlob')), 'filled before encoding')

  const opaque = fakeEnv()
  const o = await surfaceOf(opaque)
  const out = await encodeSurface(o.surface, { format: 'jpeg' }, opaque)
  assert.deepEqual(out.notes, [])
  assert.ok(!opaque.calls.some((c) => c.startsWith('fillBehind')))
  t.release()
  o.release()
})

test('encode: GIF is written by our encoder (no toBlob), with the same notes as before', async () => {
  const env = fakeEnv({ width: 4, height: 2, pixels: (x) => (x < 2 ? [0, 0, 0, 0] : [255, 0, 0, 255]) })
  const decoded = await surfaceOf(env)
  const out = await encodeSurface(decoded.surface, { format: 'gif' }, env)
  assert.equal(await sniffBlob(out.blob), 'gif')
  assert.equal(out.blob.type, 'image/gif')
  assert.ok(!env.calls.some((c) => c.startsWith('toBlob')))
  const gif = readGif(new Uint8Array(await out.blob.arrayBuffer()))
  assert.deepEqual(pixelAt(gif, 0), [0, 0, 0, 0])
  assert.deepEqual(pixelAt(gif, 3), [255, 0, 0, 255])
  assert.deepEqual(out.notes, [])

  const soft = fakeEnv({ pixels: () => [1, 2, 3, 128] })
  const s = await surfaceOf(soft)
  assert.match((await encodeSurface(s.surface, { format: 'gif' }, soft)).notes.join(' '), /soft edges were hardened/)
  decoded.release()
  s.release()
})

test('encode: GIF encoding stays in bands, and progress grows to 1 while it works', async () => {
  const env = fakeEnv({ width: 1000, height: 3000, pixels: (x, y) => (x === 0 && y === 0 ? [1, 2, 3, 128] : [(y >> 3) & 255, 50, 50, 255]) })
  const decoded = await surfaceOf(env)
  const seen = []
  await encodeSurface(decoded.surface, { format: 'gif', onProgress: (p) => seen.push(p) }, env)
  assert.ok(readsOf(env).every(([, rows]) => rows * 1000 <= 1 << 20), 'no read is bigger than one band')
  assert.equal(seen[0], 0)
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.every((p, i) => i === 0 || p >= seen[i - 1]))
  assert.ok(seen.length > 4, 'progress is reported per band, not just at the ends')
  decoded.release()
})

test('encode: the page gets a turn before the heavy step', async () => {
  const env = fakeEnv()
  const decoded = await surfaceOf(env)
  await encodeSurface(decoded.surface, { format: 'png' }, env)
  assert.ok(env.calls.indexOf('yield') < env.calls.findIndex((c) => c.startsWith('toBlob')))
  decoded.release()
})

test('encode: formats are checked before any work, and mislabelled output is refused', async () => {
  const env = fakeEnv()
  const decoded = await surfaceOf(env)
  const before = env.calls.length
  await assert.rejects(encodeSurface(decoded.surface, { format: 'avif', capabilities: caps({ encode: { avif: false } }) }, env), /can't create AVIF files/)
  await assert.rejects(encodeSurface(decoded.surface, { format: 'tiff' }, env), /Choose an output format/)
  assert.equal(env.calls.length, before)
  const liar = fakeEnv({ blobFor: () => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0] })
  const l = await surfaceOf(liar)
  await assert.rejects(encodeSurface(l.surface, { format: 'webp' }, liar), /can't create WebP files, so nothing was converted/)
  await assert.rejects(encodeSurface(l.surface, { format: 'webp' }, fakeEnv({ nullBlob: true })), ToolError)
  decoded.release()
  l.release()
})

test('encode: a browser that returns no blob reports the image as too large', async () => {
  const env = fakeEnv({ width: 20000, height: 20000, nullBlob: true })
  const decoded = await surfaceOf(env)
  await assert.rejects(encodeSurface(decoded.surface, { format: 'png' }, env), /20000 × 20000 px\) is too large/)
  decoded.release()
})

test('encode: cancelling stops before encoding and leaves the surface to its owner', async () => {
  const controller = new AbortController()
  const env = fakeEnv()
  const decoded = await surfaceOf(env)
  controller.abort()
  await assert.rejects(encodeSurface(decoded.surface, { format: 'png', signal: controller.signal }, env), isAbortError)
  assert.ok(!env.calls.some((c) => c.startsWith('toBlob')))
  assert.equal(released(env), 0)
  decoded.release()
})

// ── the point of the split: work between the stages ──────

test('a tool can change the picture between decoding and encoding, using the same two stages', async () => {
  const env = fakeEnv({ width: 40, height: 30 })
  const decoded = await decodeToSurface(png(), env)
  let edited = null
  try {
    edited = env.createSurface(10, 10)
    edited.drawSurface(decoded.surface, { sx: 5, sy: 5, sw: 20, sh: 20 })
    const out = await encodeSurface(edited, { format: 'webp' }, env)
    assert.deepEqual([out.width, out.height], [10, 10])
    assert.equal(await sniffBlob(out.blob), 'webp')
  } finally {
    edited?.release()
    decoded.release()
  }
  const [original, copy] = env.surfaces
  assert.deepEqual(copy.draws.map((d) => [d.kind, d.source === decoded.surface, d.region]), [['surface', true, { sx: 5, sy: 5, sw: 20, sh: 20 }]])
  assert.ok(original.released && copy.released)
})

// ── compatibility of convert.js ──────────────────────────

test('convert.js still exports what other code imports from it, and they are the pipeline\'s own', () => {
  for (const name of ['convertImage', 'convertImages', 'outputFilename', 'animationNote', 'BACKGROUNDS']) {
    assert.ok(name in convertModule, name)
  }
  assert.equal(convertModule.BACKGROUNDS, BACKGROUNDS)
  assert.equal(convertModule.animationNote, animationNote)
})

test('convertImage: notes keep their order (animation, already this format, background fill)', async () => {
  const apng = makeApng(2, 2, 2)
  const env = fakeEnv({ pixels: (x) => (x === 0 ? [0, 0, 0, 0] : [1, 1, 1, 255]) })
  const { notes } = await convertModule.convertImage(file('spin.png', apng), { format: 'png' }, env)
  assert.equal(notes.length, 2)
  assert.match(notes[0], /animated PNG \(APNG\)/)
  assert.match(notes[1], /already PNG/)
  const jpg = await convertModule.convertImage(file('spin.png', apng), { format: 'jpeg', quality: 60 }, env)
  assert.equal(jpg.notes.length, 2)
  assert.match(jpg.notes[1], /filled with white/)
})

test('convertImage: progress still runs 0 to 1 in order, with the decoded picture accounting for the first part', async () => {
  const env = fakeEnv()
  const seen = []
  await convertModule.convertImage(png(), { format: 'png', onProgress: (p) => seen.push(p) }, env)
  assert.equal(seen[0], 0)
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.every((p, i) => i === 0 || p >= seen[i - 1]), seen.join())
  assert.ok(seen.includes(0.45), 'decoding ends at 45%')
})

test('convertImage: releases the canvas and bitmap on every outcome', async () => {
  const ok = fakeEnv()
  await convertModule.convertImage(png(), { format: 'png' }, ok)
  const failing = fakeEnv({ nullBlob: true })
  await assert.rejects(convertModule.convertImage(png(), { format: 'png' }, failing))
  const controller = new AbortController()
  const cancelled = fakeEnv({ onRead: () => controller.abort() })
  await assert.rejects(convertModule.convertImage(png(), { format: 'jpeg', signal: controller.signal }, cancelled), isAbortError)
  for (const env of [ok, failing, cancelled]) {
    assert.equal(released(env), 1)
    assert.equal(closed(env), 1)
  }
})

test('resolveOutputFormat is the single place that refuses formats', () => {
  assert.throws(() => resolveOutputFormat('nope'), /Choose an output format/)
  assert.throws(() => resolveOutputFormat('avif', caps({ encode: { avif: false } })), /can't create AVIF files/)
  assert.equal(resolveOutputFormat('gif', caps()).id, 'gif')
})
