import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ENLARGE_NOTE, MAX_SIDE, chooseFormat, linkSizes, measureImage, planResize, resizeImage, resizeImages,
} from '../src/lib/image/resize.js'
import { planSteps, scaleToSurface } from '../src/lib/image/scale.js'
import { buildResizeFields } from '../src/lib/image/resize-settings.js'
import { ToolError, isAbortError } from '../src/utils/errors.js'
import { caps, file as plainFile, fakeEnv, HEADERS, sniffBlob as sniff } from './helpers/fake-image-env.js'
import { makePng } from './helpers/png.js'

const png = (name) => plainFile(name, makePng(2, 2))
const typed = (name, mime) => plainFile(name, Uint8Array.from(HEADERS[mime]))
const plan = (source, settings) => planResize(source, settings)
const refuses = (source, settings, pattern) => assert.throws(() => plan(source, settings), (e) => e instanceof ToolError && pattern.test(e.message))

// An env where each file has its own size, taken from a "name -> [w, h]" table.
function sizedEnv(sizes, options = {}) {
  const env = fakeEnv(options)
  env.decode = async (f) => {
    env.calls.push(`decode:${f.name}`)
    await options.onDecode?.(f)
    const [width, height] = sizes[f.name] ?? [4, 3]
    return { width, height, close: () => env.calls.push('bitmap.close') }
  }
  return env
}

// ── percentage ──────────────────────────────────────────

test('percentage: each image is scaled by its own size', () => {
  assert.deepEqual(plan({ width: 1000, height: 500 }, { mode: 'percent', percent: 50 }), { width: 500, height: 250, unchanged: false, enlarged: false, notes: [] })
  assert.deepEqual([plan({ width: 333, height: 111 }, { mode: 'percent', percent: 50 }).width, plan({ width: 333, height: 111 }, { mode: 'percent', percent: 50 }).height], [167, 56])
  assert.equal(plan({ width: 800, height: 600 }, { mode: 'percent', percent: 100 }).unchanged, true)
})

test('percentage: never produces a zero-sized image', () => {
  const result = plan({ width: 1000, height: 3 }, { mode: 'percent', percent: 1 })
  assert.deepEqual([result.width, result.height], [10, 1])
  const tiny = plan({ width: 1, height: 1 }, { mode: 'percent', percent: 1 })
  assert.deepEqual([tiny.width, tiny.height], [1, 1])
})

test('percentage: above 100% needs enlarging to be allowed, and then carries the warning', () => {
  refuses({ width: 10, height: 10 }, { mode: 'percent', percent: 150 }, /Allow enlarging/)
  const result = plan({ width: 10, height: 20 }, { mode: 'percent', percent: 150, allowUpscale: true })
  assert.deepEqual([result.width, result.height, result.enlarged], [15, 30, true])
  assert.deepEqual(result.notes, [ENLARGE_NOTE])
})

test('percentage: out-of-range or invalid values are refused', () => {
  for (const percent of [0, -5, 201, NaN, null, 'abc']) refuses({ width: 10, height: 10 }, { mode: 'percent', percent, allowUpscale: true }, /percentage between/)
})

// ── exact size and aspect lock ──────────────────────────

test('exact, unlocked: every image gets exactly the size, and a changed shape is mentioned', () => {
  const same = plan({ width: 400, height: 300 }, { mode: 'exact', width: 200, height: 150, lock: false })
  assert.deepEqual([same.width, same.height, same.notes], [200, 150, []])
  const squashed = plan({ width: 400, height: 300 }, { mode: 'exact', width: 100, height: 100, lock: false })
  assert.deepEqual([squashed.width, squashed.height], [100, 100])
  assert.match(squashed.notes[0], /stretched or squashed/)
})

test('exact, locked: the driver side is kept and the other follows each image', () => {
  const byWidth = plan({ width: 400, height: 300 }, { mode: 'exact', width: 200, height: 999, lock: true, driver: 'width' })
  assert.deepEqual([byWidth.width, byWidth.height], [200, 150])
  const byHeight = plan({ width: 400, height: 300 }, { mode: 'exact', width: 999, height: 60, lock: true, driver: 'height' })
  assert.deepEqual([byHeight.width, byHeight.height], [80, 60])
  const portrait = plan({ width: 300, height: 600 }, { mode: 'exact', width: 100, height: 1, lock: true, driver: 'width' })
  assert.deepEqual([portrait.width, portrait.height], [100, 200])
})

test('exact, locked: ratio is preserved within a pixel of rounding, and never rounds to zero', () => {
  for (const [w, h, target] of [[1920, 1080, 777], [1001, 333, 123], [5000, 3, 40]]) {
    const result = plan({ width: w, height: h }, { mode: 'exact', width: target, height: 1, lock: true, driver: 'width' })
    assert.ok(Math.abs(result.height - (h * target) / w) <= 0.5 + 1e-9 || result.height === 1)
    assert.ok(result.height >= 1)
  }
})

test('exact: invalid sizes are refused with a readable message', () => {
  for (const [width, height] of [[0, 10], [10, 0], [-1, 5], [1.5, 5], [null, 5], [NaN, 5]]) {
    refuses({ width: 100, height: 100 }, { mode: 'exact', width, height, lock: false, allowUpscale: true }, /at least 1 pixel/)
  }
})

test('exact: bigger than the original is refused unless enlarging is on', () => {
  refuses({ width: 100, height: 100 }, { mode: 'exact', width: 200, height: 200, lock: false }, /smaller than the 200 × 200 px/)
  assert.equal(plan({ width: 100, height: 100 }, { mode: 'exact', width: 200, height: 200, lock: false, allowUpscale: true }).enlarged, true)
  // One bigger side is enough to count as enlarging.
  refuses({ width: 100, height: 100 }, { mode: 'exact', width: 50, height: 120, lock: false }, /Allow enlarging/)
})

test('linkSizes: the other side follows the one that was typed', () => {
  assert.deepEqual(linkSizes({ lock: true, width: 800, height: 1 }, 2, 'width'), { driver: 'width', height: 400 })
  assert.deepEqual(linkSizes({ lock: true, width: 1, height: 300 }, 2, 'height'), { driver: 'height', width: 600 })
  assert.deepEqual(linkSizes({ lock: false, width: 800, height: 1 }, 2, 'width'), { driver: 'width' })
  assert.deepEqual(linkSizes({ lock: true, width: 800, height: 1 }, null, 'width'), { driver: 'width' })
  assert.deepEqual(linkSizes({ lock: true, width: null, height: 1 }, 2, 'width'), { driver: 'width' })
  // Turning the lock on re-applies the side typed last.
  assert.deepEqual(linkSizes({ lock: true, width: 1, height: 300, driver: 'height' }, 2, 'lock'), { width: 600 })
  assert.deepEqual(linkSizes({ lock: true, width: 100, height: 300 }, 4, 'lock'), { height: 25 })
  assert.deepEqual(linkSizes({ lock: true, width: 1, height: 1 }, 1000, 'width'), { driver: 'width', height: 1 })
})

// ── fit within ──────────────────────────────────────────

test('fit: keeps the shape and never goes over either limit', () => {
  const wide = plan({ width: 4000, height: 2000 }, { mode: 'fit', maxWidth: 1000, maxHeight: 1000 })
  assert.deepEqual([wide.width, wide.height], [1000, 500])
  const tall = plan({ width: 2000, height: 4000 }, { mode: 'fit', maxWidth: 1000, maxHeight: 1000 })
  assert.deepEqual([tall.width, tall.height], [500, 1000])
  for (const [w, h, mw, mh] of [[1999, 1001, 640, 480], [3, 5000, 100, 100], [7919, 6007, 333, 777], [100, 100, 7, 7]]) {
    const r = plan({ width: w, height: h }, { mode: 'fit', maxWidth: mw, maxHeight: mh })
    assert.ok(r.width <= mw && r.height <= mh && r.width >= 1 && r.height >= 1, `${w}x${h} -> ${r.width}x${r.height}`)
    if (Math.min(r.width, r.height) > 1) assert.ok(Math.abs(r.width / r.height - w / h) / (w / h) < 1 / Math.min(r.width, r.height) + 1e-9, `${w}x${h} -> ${r.width}x${r.height}`)
  }
})

test('fit: one limit alone is enough', () => {
  assert.deepEqual([plan({ width: 400, height: 200 }, { mode: 'fit', maxWidth: 100, maxHeight: null }).height], [50])
  assert.deepEqual([plan({ width: 400, height: 200 }, { mode: 'fit', maxWidth: null, maxHeight: 50 }).width], [100])
  refuses({ width: 10, height: 10 }, { mode: 'fit', maxWidth: null, maxHeight: null }, /maximum width or height/)
})

test('fit: a smaller image is left alone unless enlarging is allowed', () => {
  const left = plan({ width: 300, height: 200 }, { mode: 'fit', maxWidth: 1000, maxHeight: 1000 })
  assert.deepEqual([left.width, left.height, left.unchanged, left.enlarged], [300, 200, true, false])
  assert.match(left.notes[0], /not enlarged/)
  const grown = plan({ width: 300, height: 200 }, { mode: 'fit', maxWidth: 600, maxHeight: 1000, allowUpscale: true })
  assert.deepEqual([grown.width, grown.height, grown.enlarged], [600, 400, true])
  assert.ok(grown.notes.includes(ENLARGE_NOTE))
})

test('fit: invalid limits are refused', () => {
  for (const limit of [0, -4, 2.5]) refuses({ width: 10, height: 10 }, { mode: 'fit', maxWidth: limit, maxHeight: null }, /at least 1 pixel/)
})

// ── large-image safeguards ──────────────────────────────

test('results larger than the maximum side are refused, whatever the mode', () => {
  refuses({ width: 10000, height: 10000 }, { mode: 'percent', percent: 200, allowUpscale: true }, /largest side allowed is 16,384/)
  refuses({ width: 100, height: 100 }, { mode: 'exact', width: MAX_SIDE + 1, height: 10, lock: false, allowUpscale: true }, /16,384/)
  assert.equal(plan({ width: 100, height: 100 }, { mode: 'exact', width: MAX_SIDE, height: 1, lock: false, allowUpscale: true }).width, MAX_SIDE)
})

test('an image with no size, or an unknown mode, is refused', () => {
  refuses({ width: 0, height: 5 }, { mode: 'percent', percent: 50 }, /no size/)
  refuses({ width: 5, height: 5 }, { mode: 'magic' }, /Choose how to resize/)
})

test('planSteps: at most halves each time, ends exactly on the target, never zero', () => {
  assert.deepEqual(planSteps({ width: 100, height: 100 }, { width: 100, height: 100 }), [{ width: 100, height: 100 }])
  assert.deepEqual(planSteps({ width: 100, height: 100 }, { width: 60, height: 60 }), [{ width: 60, height: 60 }])
  assert.deepEqual(planSteps({ width: 8000, height: 4000 }, { width: 1000, height: 500 }), [
    { width: 4000, height: 2000 }, { width: 2000, height: 1000 }, { width: 1000, height: 500 },
  ])
  for (const [from, to] of [[{ width: 10000, height: 7 }, { width: 3, height: 1 }], [{ width: 123, height: 4567 }, { width: 5, height: 77 }], [{ width: 50, height: 50 }, { width: 400, height: 400 }]]) {
    const steps = planSteps(from, to)
    assert.deepEqual(steps.at(-1), to)
    let previous = from
    for (const step of steps) {
      assert.ok(step.width >= 1 && step.height >= 1)
      if (step.width < previous.width || step.height < previous.height) assert.ok(step.width >= previous.width / 2 - 1 && step.height >= previous.height / 2 - 1)
      previous = step
    }
  }
})

test('scaleToSurface: at most two surfaces are alive at once and the rest are released', async () => {
  const env = fakeEnv()
  const source = { width: 8000, height: 4000 }
  const surface = await scaleToSurface(env, source, { width: 1000, height: 500 })
  assert.deepEqual([surface.width, surface.height], [1000, 500])
  assert.equal(env.surfaces.length, 3)
  assert.deepEqual(env.surfaces.map((s) => s.released), [true, true, false])
  // Peak: at no point more than two unreleased surfaces.
  let live = 0
  let peak = 0
  for (const call of env.calls) {
    if (call.startsWith('surface:')) peak = Math.max(peak, ++live)
    if (call === 'release') live--
  }
  assert.ok(peak <= 2, `peak ${peak}`)
  assert.equal(env.surfaces[0].draws[0].kind, 'image')
  assert.equal(env.surfaces[1].draws[0].kind, 'surface')
  assert.deepEqual(env.surfaces[0].draws[0].region, { dw: 4000, dh: 2000 })
})

test('scaleToSurface: the first step never allocates a full-size canvas when shrinking', async () => {
  const env = fakeEnv()
  await scaleToSurface(env, { width: 16000, height: 16000 }, { width: 100, height: 100 })
  assert.ok(Math.max(...env.surfaces.map((s) => s.width)) <= 8000)
})

test('scaleToSurface: cancelling releases every surface', async () => {
  const controller = new AbortController()
  const env = fakeEnv()
  env.yieldToUI = async () => { env.calls.push('yield'); controller.abort() }
  await assert.rejects(scaleToSurface(env, { width: 8000, height: 8000 }, { width: 100, height: 100 }, { signal: controller.signal }), isAbortError)
  assert.ok(env.surfaces.every((s) => s.released))
})

test('scaleToSurface: a canvas the browser refuses leaves nothing behind', async () => {
  const env = fakeEnv()
  const create = env.createSurface
  env.createSurface = (w, h, o) => { if (w < 4000) throw new Error('Canvas too large'); return create(w, h, o) }
  await assert.rejects(scaleToSurface(env, { width: 8000, height: 8000 }, { width: 100, height: 100 }), /Canvas too large/)
  assert.ok(env.surfaces.every((s) => s.released))
})

// ── one image ───────────────────────────────────────────

test('resizeImage: percent produces the planned size, verified format and notes', async () => {
  const env = sizedEnv({ 'a.png': [400, 200] })
  const result = await resizeImage(png('a.png'), { mode: 'percent', percent: 50, format: 'png', capabilities: caps() }, env)
  assert.deepEqual([result.width, result.height, result.sourceWidth, result.sourceHeight], [200, 100, 400, 200])
  assert.equal(await sniff(result.blob), 'png')
  assert.equal(result.format, 'png')
  assert.deepEqual([env.surfaces.at(-1).width, env.surfaces.at(-1).height], [200, 100])
})

test('resizeImage: the planner runs before any surface is allocated, so a refusal costs nothing', async () => {
  const env = sizedEnv({ 'a.png': [100, 100] })
  await assert.rejects(resizeImage(png('a.png'), { mode: 'exact', width: 500, height: 500, lock: false, format: 'png', capabilities: caps() }, env), (e) => e instanceof ToolError && /Allow enlarging/.test(e.message))
  assert.equal(env.surfaces.length, 0)
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
})

test('resizeImage: resources are released after success', async () => {
  const env = sizedEnv({ 'a.png': [1000, 1000] })
  await resizeImage(png('a.png'), { mode: 'percent', percent: 10, format: 'jpeg', capabilities: caps() }, env)
  assert.ok(env.surfaces.length >= 1 && env.surfaces.every((s) => s.released))
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
})

test('format "original" keeps PNG, JPG and WebP and says so only when it has to change', async () => {
  const cases = [['image/png', 'a.png', 'png'], ['image/jpeg', 'a.jpg', 'jpeg'], ['image/webp', 'a.webp', 'webp']]
  for (const [mime, name, id] of cases) {
    const result = await resizeImage(typed(name, mime), { mode: 'percent', percent: 50, format: 'original', capabilities: caps() }, sizedEnv({ [name]: [10, 10] }))
    assert.equal(result.format, id)
    assert.equal(await sniff(result.blob), id)
    assert.deepEqual(result.notes, [])
  }
})

test('format "original" falls back to PNG for types it cannot write, and says so', async () => {
  assert.deepEqual(chooseFormat('original', 'gif', caps()), { id: 'png', note: "GIF can't be saved in its own format here, so it was saved as PNG." })
  assert.equal(chooseFormat('original', 'avif', caps()).id, 'png')
  const noWebp = caps({ encode: { png: true, jpeg: true, webp: false, avif: false, gif: true } })
  const fallback = chooseFormat('original', 'webp', noWebp)
  assert.equal(fallback.id, 'png')
  assert.match(fallback.note, /saved as PNG/)
  assert.deepEqual(chooseFormat('webp', 'png', caps()), { id: 'webp', note: null })
})

test('a format the browser cannot make fails at once, before any work', async () => {
  const env = sizedEnv({})
  const noWebp = caps({ encode: { png: true, jpeg: true, webp: false, avif: false, gif: true } })
  await assert.rejects(resizeImage(png('a.png'), { mode: 'percent', percent: 50, format: 'webp', capabilities: noWebp }, env), (e) => e instanceof ToolError && /can't create WebP/.test(e.message))
  assert.deepEqual(env.calls, [])
})

test('format verification: a browser that returns a different format is never reported as the one asked for', async () => {
  const env = sizedEnv({ 'a.png': [10, 10] }, { blobFor: () => HEADERS['image/png'] })
  await assert.rejects(resizeImage(png('a.png'), { mode: 'percent', percent: 50, format: 'webp', capabilities: caps() }, env), (e) => e instanceof ToolError && /can't create WebP/.test(e.message))
  const nothing = sizedEnv({ 'a.png': [10, 10] }, { nullBlob: true })
  await assert.rejects(resizeImage(png('a.png'), { mode: 'percent', percent: 50, format: 'jpeg', capabilities: caps() }, nothing), ToolError)
})

test('JPG output fills transparency and says so; quality is passed as a fraction', async () => {
  const env = sizedEnv({ 'a.png': [10, 10] }, { pixels: () => [0, 0, 0, 0] })
  const result = await resizeImage(png('a.png'), { mode: 'percent', percent: 50, format: 'jpeg', quality: 70, background: 'black', capabilities: caps() }, env)
  assert.ok(env.calls.includes('toBlob:image/jpeg:0.7'))
  assert.match(result.notes.join(' '), /filled with black/)
})

test('animated images are resized as their first frame, and the note is kept', async () => {
  const { makeApng } = await import('./helpers/png.js')
  const result = await resizeImage(plainFile('a.png', makeApng()), { mode: 'percent', percent: 50, format: 'png', capabilities: caps() }, sizedEnv({ 'a.png': [10, 10] }))
  assert.ok(result.notes.some((n) => /first frame|animat/i.test(n)))
})

test('a surface the browser cannot create is reported as too large for this browser', async () => {
  const env = sizedEnv({ 'a.png': [100, 100] }, { surfaceError: new Error('Canvas too large') })
  await assert.rejects(resizeImage(png('a.png'), { mode: 'percent', percent: 100, format: 'png', capabilities: caps() }, env), (e) => e instanceof ToolError && /too large|memory|big/i.test(e.message))
})

test('an unreadable file is a readable error', async () => {
  const env = fakeEnv({ decodeError: new Error('bad') })
  await assert.rejects(resizeImage(png('broken.png'), { mode: 'percent', percent: 50, format: 'png', capabilities: caps() }, env), (e) => e instanceof ToolError && /broken\.png/.test(e.message))
})

test('cancelling stops the work and releases everything', async () => {
  const controller = new AbortController()
  const env = sizedEnv({ 'a.png': [8000, 8000] })
  env.yieldToUI = async () => { env.calls.push('yield'); controller.abort() }
  await assert.rejects(resizeImage(png('a.png'), { mode: 'percent', percent: 1, format: 'png', signal: controller.signal, capabilities: caps() }, env), isAbortError)
  assert.ok(env.surfaces.every((s) => s.released))
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
  assert.ok(!env.calls.some((c) => c.startsWith('toBlob')))
})

test('progress rises to 1', async () => {
  const seen = []
  await resizeImage(png('a.png'), { mode: 'percent', percent: 50, format: 'png', capabilities: caps(), onProgress: (p) => seen.push(p) }, sizedEnv({}))
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.every((p, i) => i === 0 || p >= seen[i - 1]))
})

// ── batches ─────────────────────────────────────────────

test('batch: common settings, per-image sizes, and names with the real size and extension', async () => {
  const env = sizedEnv({ 'wide.png': [400, 200], 'tall.jpg': [200, 400] })
  const { outputs, failures } = await resizeImages(
    [png('wide.png'), typed('tall.jpg', 'image/jpeg')],
    { mode: 'exact', width: 100, height: 1, lock: true, driver: 'width', format: 'original', capabilities: caps() },
    env,
  )
  assert.equal(failures.length, 0)
  assert.deepEqual(outputs.map((o) => o.name), ['wide-100x50.png', 'tall-100x200.jpg'])
  assert.deepEqual(outputs.map((o) => [o.width, o.height]), [[100, 50], [100, 200]])
  assert.deepEqual(outputs.map((o) => [o.sourceWidth, o.sourceHeight]), [[400, 200], [200, 400]])
  assert.equal(await sniff(outputs[0].blob), 'png')
  assert.equal(await sniff(outputs[1].blob), 'jpeg')
  assert.match(outputs[0].details[0], /Resized from 400 × 200 px to 100 × 50 px/)
})

test('batch: file extensions follow the format that was really produced', async () => {
  const env = sizedEnv({ 'a.png': [10, 10], 'b.gif': [10, 10] })
  const { outputs } = await resizeImages([png('a.png'), plainFile('b.gif', new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0]))], { mode: 'percent', percent: 50, format: 'jpeg', capabilities: caps() }, env)
  assert.deepEqual(outputs.map((o) => o.name), ['a-5x5.jpg', 'b-5x5.jpg'])
})

test('batch: same-named inputs get distinct output names', async () => {
  const env = sizedEnv({})
  const { outputs } = await resizeImages([png('same.png'), png('same.png')], { mode: 'percent', percent: 50, format: 'png', capabilities: caps() }, env)
  assert.deepEqual(outputs.map((o) => o.name), ['same-2x2.png', 'same-2x2 (2).png'])
})

test('batch: unsafe names are made safe', async () => {
  const { outputs } = await resizeImages([png('a:b?.png')], { mode: 'percent', percent: 50, format: 'png', capabilities: caps() }, sizedEnv({}))
  assert.ok(!/[:?]/.test(outputs[0].name))
})

test('batch: one bad file does not stop the rest, and says which and why', async () => {
  const env = sizedEnv({ 'small.png': [50, 50], 'big.png': [800, 800] })
  const { outputs, failures } = await resizeImages(
    [png('small.png'), png('big.png')],
    { mode: 'exact', width: 200, height: 200, lock: false, format: 'png', capabilities: caps() },
    env,
  )
  assert.deepEqual(outputs.map((o) => o.name), ['big-200x200.png'])
  assert.equal(failures.length, 1)
  assert.equal(failures[0].file.name, 'small.png')
  assert.match(failures[0].message, /Allow enlarging/)
  assert.ok(env.surfaces.every((s) => s.released))
})

test('batch: an unreadable file is isolated', async () => {
  const env = sizedEnv({})
  const base = env.decode
  env.decode = async (f) => { if (f.name === 'bad.png') throw new Error('x'); return base(f) }
  const { outputs, failures } = await resizeImages([png('a.png'), png('bad.png'), png('c.png')], { mode: 'percent', percent: 50, format: 'png', capabilities: caps() }, env)
  assert.equal(outputs.length, 2)
  assert.deepEqual(failures.map((f) => f.file.name), ['bad.png'])
})

test('batch: files are processed one at a time, each fully released before the next', async () => {
  const env = sizedEnv({})
  await resizeImages([png('a.png'), png('b.png'), png('c.png')], { mode: 'percent', percent: 50, format: 'png', capabilities: caps() }, env)
  let live = 0
  let peak = 0
  for (const call of env.calls) {
    if (call.startsWith('surface:')) peak = Math.max(peak, ++live)
    if (call === 'release') live--
  }
  assert.equal(peak, 1)
  assert.equal(live, 0)
})

test('batch: cancelling stops it, releases everything and produces no further files', async () => {
  const controller = new AbortController()
  const env = sizedEnv({}, { onDecode: (f) => { if (f.name === 'b.png') controller.abort() } })
  await assert.rejects(resizeImages([png('a.png'), png('b.png'), png('c.png')], { mode: 'percent', percent: 50, format: 'png', capabilities: caps(), signal: controller.signal }, env), isAbortError)
  assert.ok(!env.calls.includes('decode:c.png'))
  assert.ok(env.surfaces.every((s) => s.released))
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, env.calls.filter((c) => c.startsWith('decode:')).length)
})

test('batch: overall progress covers the whole list', async () => {
  const seen = []
  await resizeImages([png('a.png'), png('b.png')], { mode: 'percent', percent: 50, format: 'png', capabilities: caps(), onProgress: (p) => seen.push(p) }, sizedEnv({}))
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.some((p) => p > 0 && p < 1))
})

test('measureImage: returns the size, or null when the file cannot be opened, and closes the bitmap', async () => {
  const env = sizedEnv({ 'a.png': [30, 20] })
  assert.deepEqual(await measureImage(png('a.png'), env), { width: 30, height: 20 })
  assert.equal(env.calls.filter((c) => c === 'bitmap.close').length, 1)
  assert.equal(await measureImage(png('x.png'), fakeEnv({ decodeError: new Error('no') })), null)
})

// ── settings ────────────────────────────────────────────

test('settings: only formats this browser can encode are offered, plus "same as original"', () => {
  const ids = (capabilities) => buildResizeFields(capabilities).find((f) => f.id === 'format').options.map((o) => o.value)
  assert.deepEqual(ids(caps()), ['original', 'png', 'jpeg', 'webp'])
  assert.deepEqual(ids(caps({ encode: { png: true, jpeg: true, webp: false, avif: false, gif: true } })), ['original', 'png', 'jpeg'])
})

test('settings: the right fields show for each mode, and invalid values are caught', () => {
  const fields = Object.fromEntries(buildResizeFields(caps()).map((f) => [f.id, f]))
  const base = { mode: 'percent', percent: 50, width: 10, height: 10, lock: true, maxWidth: 100, maxHeight: 100, allowUpscale: false, format: 'png' }
  assert.equal(fields.percent.showWhen(base), true)
  assert.equal(fields.width.showWhen(base), false)
  assert.equal(fields.width.showWhen({ ...base, mode: 'exact' }), true)
  assert.equal(fields.lock.showWhen({ ...base, mode: 'exact' }), true)
  assert.equal(fields.maxWidth.showWhen({ ...base, mode: 'fit' }), true)
  assert.equal(fields.quality.showWhen({ ...base, format: 'png' }), false)
  assert.equal(fields.quality.showWhen({ ...base, format: 'webp' }), true)
  assert.match(fields.percent.validate(150, base), /Allow enlarging/)
  assert.equal(fields.percent.validate(150, { ...base, allowUpscale: true }), '')
  assert.match(fields.maxWidth.validate(null, { ...base, maxHeight: null }), /maximum width or height/)
  assert.equal(fields.maxWidth.validate(null, base), '')
  assert.match(fields.allowUpscale.help({ ...base, allowUpscale: true }), /cannot add detail/)
  for (const id of ['width', 'height', 'maxWidth', 'maxHeight']) assert.deepEqual([fields[id].min, fields[id].max, fields[id].integer], [1, MAX_SIDE, true])
})
