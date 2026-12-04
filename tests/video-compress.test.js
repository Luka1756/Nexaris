import test from 'node:test'
import assert from 'node:assert/strict'
import { detectVideoCapabilities } from '../src/lib/video/capabilities.js'
import { compressVideo, compressVideos, judgeSize } from '../src/lib/video/compress.js'
import { isVideoBusy, acquireVideoLock } from '../src/lib/video/lock.js'
import { inspectVideoFile, describeInfo, formatDuration } from '../src/lib/video/probe.js'
import { ToolError, isAbortError } from '../src/utils/errors.js'
import { createFakeEngine, fakeVideoFile } from './helpers/fake-video-engine.js'

const env = { hasVideoCodecs: () => true, hasAudioDecoder: () => true }
const settings = (extra = {}) => ({ format: 'mp4', preset: 'balanced', customBitrate: 1500, resolution: 'original', audio: 'keep', ...extra })
async function setup(options, file = fakeVideoFile({}, { bytes: 50_000 })) {
  const fake = createFakeEngine(options)
  const capabilities = await detectVideoCapabilities(fake.engine, env)
  return { ...fake, capabilities, file, run: (s = settings(), extra = {}) => compressVideo(file, s, { engine: fake.engine, capabilities, ...extra }) }
}

test('judgeSize compares bytes only', () => {
  assert.equal(judgeSize(100, 99), 'smaller')
  assert.equal(judgeSize(100, 100), 'same')
  assert.equal(judgeSize(100, 101), 'larger')
})

test('compress: a smaller result is delivered as Compressed with accurate numbers', async () => {
  const { run, stats } = await setup({ outputBytes: 12_000 })
  const out = await run()
  assert.equal(out.status.label, 'Compressed')
  assert.equal(out.status.kind, 'success')
  assert.equal(out.name, 'clip-compressed.mp4')
  assert.equal(out.blob.type, 'video/mp4')
  assert.equal(out.blob.size, 12_000)
  assert.equal(out.stats.kept, 'compressed')
  assert.equal(out.stats.savedBytes, 38_000)
  assert.equal(out.stats.percentSaved, 76)
  assert.equal(out.stats.format, 'mp4')
  assert.ok(out.details.some((d) => /Saved .* \(76%\)/.test(d)))
  assert.ok(out.details.some((d) => /1280×720 → 1280×720/.test(d)))
  assert.ok(out.details.some((d) => /Processed in/.test(d)))
  assert.equal(stats.executed, 1)
})

test('compress: the engine is configured deliberately (forced re-encode, bitrate, exact size, audio copied)', async () => {
  const { run, stats } = await setup({ outputBytes: 12_000 })
  await run(settings({ resolution: '480' }))
  const { video, audio } = stats.lastOptions
  assert.equal(video.forceTranscode, true)
  assert.equal(video.codec, 'avc')
  assert.deepEqual([video.width, video.height, video.fit], [854, 480, 'fill'])
  assert.ok(video.quality.options.bitrate >= 100_000)
  assert.deepEqual(audio, {}, 'audio is left to be copied')
})

test('compress: WebM output re-encodes AAC audio to Opus and verifies it', async () => {
  const { run, stats } = await setup({ outputBytes: 12_000 })
  const out = await run(settings({ format: 'webm' }))
  assert.equal(out.name, 'clip-compressed.webm')
  assert.equal(out.blob.type, 'video/webm')
  assert.deepEqual(stats.lastOptions.audio, { codec: 'opus', forceTranscode: true })
  assert.ok(out.notes.some((n) => /re-encoded to Opus/.test(n)))
})

test('compress: removing audio discards it explicitly and the output is verified without audio', async () => {
  const { run, stats } = await setup({ outputBytes: 12_000 })
  const out = await run(settings({ audio: 'remove' }))
  assert.deepEqual(stats.lastOptions.audio, { discard: true })
  assert.ok(out.notes.some((n) => /removed, as you chose/.test(n)))
  assert.match(out.details.join(), /audio removed/)
})

test('size safeguard: a larger result keeps the original and says so', async () => {
  const { run, file } = await setup({ outputBytes: 90_000 })
  const out = await run()
  assert.equal(out.status.kind, 'info')
  assert.match(out.status.label, /Original kept/)
  assert.equal(out.name, file.name, 'the original keeps its own name')
  assert.equal(out.blob.size, file.size)
  assert.equal(await out.blob.text(), await file.text(), 'and its exact bytes')
  assert.equal(out.stats.kept, 'original')
  assert.equal(out.stats.savedBytes, 0)
  assert.equal(out.stats.percentSaved, 0)
  assert.ok(out.notes.some((n) => /larger, so the original was kept/.test(n)))
  assert.ok(out.details.includes('Saved 0 B (0%)'))
})

test('size safeguard: an equal-size result does not claim savings', async () => {
  const { run } = await setup({ outputBytes: 50_000 })
  const out = await run()
  assert.equal(out.stats.kept, 'original')
  assert.equal(out.stats.savedBytes, 0)
  assert.ok(out.notes.some((n) => /same size, so the original was kept/.test(n)))
  assert.notEqual(out.status.label, 'Compressed')
})

test('tracks: an output that lost its audio is refused, not delivered', async () => {
  const { run } = await setup({ outputBytes: 12_000, tamper: (d) => ({ ...d, audio: null }) })
  await assert.rejects(run(), (e) => e instanceof ToolError && /audio track is missing/.test(e.message) && /discarded/.test(e.message))
})

test('tracks: an output with the wrong video codec or size is refused', async () => {
  const wrongCodec = await setup({ outputBytes: 12_000, tamper: (d) => ({ ...d, video: { ...d.video, codec: 'vp9' } }) })
  await assert.rejects(wrongCodec.run(), /VP9, not the expected H\.264/)
  const wrongSize = await setup({ outputBytes: 12_000, tamper: (d) => ({ ...d, video: { ...d.video, width: 100 } }) })
  await assert.rejects(wrongSize.run(), /picture is 100/)
})

test('tracks: an output that is too short is refused', async () => {
  const { run } = await setup({ outputBytes: 12_000, tamper: (d) => ({ ...d, duration: 2 }) })
  await assert.rejects(run(), /lasts 2\.0 s, but the original lasts 10\.0 s/)
})

test('tracks: a track the engine reports as discarded stops the job before encoding', async () => {
  const { run, stats } = await setup({ discard: [{ reason: 'no_encodable_target_codec', track: { type: 'audio', codec: 'aac' } }] })
  await assert.rejects(run(), (e) => e instanceof ToolError && /could not keep the audio \(AAC\) track/.test(e.message))
  assert.equal(stats.executed, 0)
})

test('tracks: discarding by the user, or an extra track beyond the first, is not an error', async () => {
  const { run } = await setup({
    outputBytes: 12_000,
    discard: [
      { reason: 'discarded_by_user', track: { type: 'audio', codec: 'aac' } },
      { reason: 'max_track_count_reached', track: { type: 'audio', codec: 'aac' } },
    ],
  })
  assert.equal((await run()).status.label, 'Compressed')
})

test('hevc: undecodable input is refused with a clear error before anything runs', async () => {
  const file = fakeVideoFile({ video: { codec: 'hevc', width: 1280, height: 720, fps: 30, bitrate: 3e6, decodable: false } })
  const { run, stats } = await setup({}, file)
  await assert.rejects(run(), (e) => e instanceof ToolError && /H\.265 \(HEVC\)/.test(e.message))
  assert.equal(stats.executed, 0)
})

test('aac: audio that cannot be held or encoded is refused before anything runs', async () => {
  const { run, stats } = await setup({ encoders: { video: ['avc', 'vp9'], audio: [] } })
  await assert.rejects(run(settings({ format: 'webm' })), /AAC.*cannot hold/)
  assert.equal(stats.executed, 0)
})

test('encoder cannot handle this size: a clear error', async () => {
  const { run } = await setup({ encodable: false })
  await assert.rejects(run(), /cannot encode H\.264 video at 1280×720/)
})

test('invalid files: unreadable and damaged input become readable errors', async () => {
  const unsupported = await setup({}, fakeVideoFile({ throws: 'UnsupportedInputFormatError' }))
  await assert.rejects(unsupported.run(), /not a readable MP4 or WebM/)
  const damaged = await setup({}, fakeVideoFile({ throws: 'Error' }))
  const { engine } = createFakeEngine()
  engine.Input = class { constructor() {} async getFormat() { throw new Error('No "moov" box found') } dispose() {} }
  await assert.rejects(inspectVideoFile(fakeVideoFile({}), engine), /damaged or incomplete/)
  assert.ok(damaged)
})

test('cancel: aborting during encoding cancels the engine, throws AbortError, delivers nothing and cleans up', async () => {
  const { run, stats } = await setup({ outputBytes: 12_000, executeDelay: 20 })
  const controller = new AbortController()
  const seen = []
  const promise = run(settings(), { signal: controller.signal, onProgress: (p) => { seen.push(p); if (seen.length === 2) controller.abort() } })
  await assert.rejects(promise, (e) => isAbortError(e))
  assert.equal(stats.canceled, 1)
  assert.ok(seen.length >= 2 && seen.length < 5, 'it stopped part way')
  assert.equal(stats.inputsDisposed, stats.inputsCreated, 'every input was disposed')
  assert.equal(isVideoBusy(), false, 'the lock was released')
})

test('cancel: already-aborted signal does nothing at all', async () => {
  const { run, stats } = await setup({ outputBytes: 12_000 })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(run(settings(), { signal: controller.signal }), (e) => isAbortError(e))
  assert.equal(stats.inputsCreated, 0)
  assert.equal(isVideoBusy(), false)
})

test('progress: values come from the engine, in order, from 0 to 1', async () => {
  const { run } = await setup({ outputBytes: 12_000 })
  const seen = []
  await run(settings(), { onProgress: (p) => seen.push(p) })
  assert.deepEqual(seen, [0.2, 0.4, 0.6, 0.8, 1])
})

test('cleanup: inputs are disposed and the lock released after success and after failure', async () => {
  const ok = await setup({ outputBytes: 12_000 })
  await ok.run()
  assert.equal(ok.stats.inputsDisposed, ok.stats.inputsCreated)
  assert.equal(isVideoBusy(), false)
  const bad = await setup({ outputBytes: 12_000, tamper: (d) => ({ ...d, audio: null }) })
  await assert.rejects(bad.run())
  assert.equal(bad.stats.inputsDisposed, bad.stats.inputsCreated)
  assert.equal(isVideoBusy(), false)
})

test('overlap: a second job while one runs is refused, and works again afterwards', async () => {
  const slow = await setup({ outputBytes: 12_000, executeDelay: 15 })
  const first = slow.run()
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(isVideoBusy(), true)
  const second = await setup({ outputBytes: 12_000 })
  await assert.rejects(second.run(), (e) => e instanceof ToolError && /still being compressed/.test(e.message))
  await first
  assert.equal(isVideoBusy(), false)
  assert.equal((await second.run()).status.label, 'Compressed')
})

test('lock: release is idempotent and cannot free someone else’s lock', () => {
  const release = acquireVideoLock()
  assert.throws(() => acquireVideoLock(), ToolError)
  release()
  const next = acquireVideoLock()
  release() // a stale second release must not unlock `next`
  assert.equal(isVideoBusy(), true)
  next()
  assert.equal(isVideoBusy(), false)
})

test('repeated sequential jobs behave the same every time and leave nothing held', async () => {
  const { run, stats } = await setup({ outputBytes: 12_000 })
  for (let i = 0; i < 25; i++) assert.equal((await run()).stats.savedBytes, 38_000)
  assert.equal(stats.executed, 25)
  assert.equal(stats.inputsDisposed, stats.inputsCreated)
  assert.equal(isVideoBusy(), false)
})

test('compressVideos reports a failure per file without throwing, and still cancels as a whole', async () => {
  const bad = fakeVideoFile({ video: { codec: 'hevc', width: 640, height: 360, fps: 30, bitrate: 1e6, decodable: false } }, { name: 'phone.mp4' })
  const { engine, capabilities } = await setup({ outputBytes: 12_000 })
  const { outputs, failures } = await compressVideos([bad], settings(), { engine, capabilities })
  assert.equal(outputs.length, 0)
  assert.equal(failures.length, 1)
  assert.match(failures[0].message, /HEVC/)
  assert.equal(failures[0].file, bad)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(compressVideos([bad], settings(), { engine, capabilities, signal: controller.signal }), (e) => isAbortError(e))
})

test('inspection: metadata is reported honestly, with unknown parts left unknown', async () => {
  const { engine } = createFakeEngine()
  const full = await inspectVideoFile(fakeVideoFile({ duration: 65 }), engine)
  assert.equal(describeInfo(full), 'MP4 · H.264 1280×720 · AAC · 1:05')
  const silent = await inspectVideoFile(fakeVideoFile({ audio: null, container: 'WebM', duration: null }), engine)
  assert.equal(describeInfo(silent), 'WebM · H.264 1280×720 · no audio · duration unknown')
  assert.equal(formatDuration(3725), '1:02:05')
  assert.equal(formatDuration(9.6), '0:10')
  const noVideo = await inspectVideoFile(fakeVideoFile({ video: null }), engine)
  assert.equal(noVideo.video, null)
  assert.match(describeInfo(noVideo), /no video track/)
})
