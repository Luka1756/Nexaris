import test from 'node:test'
import assert from 'node:assert/strict'
import { detectVideoCapabilities, availableContainers, describeContainer } from '../src/lib/video/capabilities.js'
import { planConversion } from '../src/lib/video/plan.js'
import { compareOutput } from '../src/lib/video/verify.js'
import { createFakeEngine } from './helpers/fake-video-engine.js'

const env = { hasWebCodecs: () => true }
const caps = async (options) => detectVideoCapabilities(createFakeEngine(options).engine, env)
const info = (extra = {}) => ({
  container: 'MP4', duration: 10, extraAudio: 0,
  video: { codec: 'avc', width: 1920, height: 1080, fps: 30, bitrate: 8_000_000, decodable: true },
  audio: { codec: 'aac', channels: 2, sampleRate: 48000, decodable: true },
  ...extra,
})
const settings = (extra = {}) => ({ format: 'mp4', preset: 'balanced', customBitrate: 1500, resolution: 'original', audio: 'keep', ...extra })

test('capabilities: no WebCodecs means unsupported, with a reason', async () => {
  const result = await detectVideoCapabilities(createFakeEngine().engine, { hasWebCodecs: () => false })
  assert.equal(result.supported, false)
  assert.match(result.reason, /WebCodecs/)
})

test('capabilities: containers are offered only when a video codec can really be encoded', async () => {
  const both = await caps()
  assert.deepEqual(availableContainers(both), ['mp4', 'webm'])
  assert.equal(both.containers.mp4.videoCodec, 'avc')
  assert.equal(both.containers.webm.videoCodec, 'vp9')
  assert.deepEqual(both.containers.mp4.audioEncode, ['opus'], 'AAC is not encodable in this fake browser')
  assert.ok(both.containers.mp4.audioCopy.includes('aac'), 'but AAC can be copied into MP4')

  const noH264 = await caps({ encoders: { video: ['vp8'], audio: [] } })
  assert.deepEqual(availableContainers(noH264), ['webm'])
  assert.equal(noH264.containers.webm.videoCodec, 'vp8', 'falls back to VP8 when VP9 cannot be encoded')
  assert.equal(noH264.containers.mp4.available, false)
  assert.match(describeContainer(noH264, 'mp4'), /not available/)

  const none = await caps({ encoders: { video: [], audio: [] } })
  assert.equal(none.supported, false)
  assert.match(none.reason, /cannot encode/)
})

test('capabilities: an engine that throws is treated as unable to encode', async () => {
  const { engine } = createFakeEngine()
  engine.getEncodableVideoCodecs = async () => { throw new Error('nope') }
  const result = await detectVideoCapabilities(engine, env)
  assert.equal(result.supported, false)
})

test('plan: MP4 keeps AAC by copying it, sized by the preset', async () => {
  const { ok, plan, errors } = planConversion({ info: info(), settings: settings(), capabilities: await caps() })
  assert.ok(ok, errors.join())
  assert.deepEqual(plan.audio, { action: 'copy', codec: 'aac' })
  assert.equal(plan.videoCodec, 'avc')
  assert.deepEqual([plan.width, plan.height], [1920, 1080])
  assert.deepEqual(plan.expected, { video: { codec: 'avc', width: 1920, height: 1080 }, audio: { codec: 'aac' } })
})

test('plan: a smaller size changes the output dimensions and the bitrate', async () => {
  const c = await caps()
  const full = planConversion({ info: info(), settings: settings(), capabilities: c }).plan
  const small = planConversion({ info: info(), settings: settings({ resolution: '480' }), capabilities: c }).plan
  assert.deepEqual([small.width, small.height], [854, 480])
  assert.ok(small.bitrate < full.bitrate)
})

test('plan: asking for a size that is not smaller warns and keeps the original size', async () => {
  const { plan, warnings } = planConversion({ info: info({ video: { ...info().video, width: 640, height: 360 } }), settings: settings({ resolution: '720' }), capabilities: await caps() })
  assert.deepEqual([plan.width, plan.height], [640, 360])
  assert.ok(warnings.some((w) => /not smaller/.test(w)))
})

test('plan: HEVC input is refused with a clear message', async () => {
  const hevc = info({ video: { ...info().video, codec: 'hevc', decodable: false } })
  const { ok, errors } = planConversion({ info: hevc, settings: settings(), capabilities: await caps() })
  assert.equal(ok, false)
  assert.match(errors[0], /H\.265 \(HEVC\)/)
  assert.match(errors[0], /cannot decode/)
})

test('plan: other undecodable codecs and missing video are refused', async () => {
  const c = await caps()
  const av1 = planConversion({ info: info({ video: { ...info().video, codec: 'av1', decodable: false } }), settings: settings(), capabilities: c })
  assert.match(av1.errors[0], /AV1/)
  const unknown = planConversion({ info: info({ video: { ...info().video, codec: null, decodable: false } }), settings: settings(), capabilities: c })
  assert.match(unknown.errors[0], /could not be identified/)
  const audioOnly = planConversion({ info: info({ video: null }), settings: settings(), capabilities: c })
  assert.match(audioOnly.errors[0], /no video track/)
})

test('plan: AAC cannot go into WebM and cannot be encoded, so the plan is refused rather than dropping audio', async () => {
  const c = await caps({ encoders: { video: ['avc', 'vp9'], audio: [] } })
  const { ok, errors } = planConversion({ info: info(), settings: settings({ format: 'webm' }), capabilities: c })
  assert.equal(ok, false)
  assert.match(errors[0], /AAC/)
  assert.match(errors[0], /MP4 output to keep the audio/, 'points to the format that can hold it')
  assert.match(errors[0], /remove the audio/)
})

test('plan: AAC into WebM is re-encoded to Opus when Opus can be encoded, and says so', async () => {
  const { ok, plan, warnings } = planConversion({ info: info(), settings: settings({ format: 'webm' }), capabilities: await caps() })
  assert.ok(ok)
  assert.deepEqual(plan.audio, { action: 'transcode', codec: 'opus' })
  assert.deepEqual(plan.expected.audio, { codec: 'opus' })
  assert.ok(warnings.some((w) => /re-encoded to Opus/.test(w)))
})

test('plan: Opus audio is copied into WebM, and undecodable audio that needs re-encoding is refused', async () => {
  const c = await caps()
  const opus = planConversion({ info: info({ audio: { codec: 'opus', decodable: true } }), settings: settings({ format: 'webm' }), capabilities: c })
  assert.deepEqual(opus.plan.audio, { action: 'copy', codec: 'opus' })
  const bad = planConversion({ info: info({ audio: { codec: 'ac3', decodable: false } }), settings: settings({ format: 'webm' }), capabilities: c })
  assert.equal(bad.ok, false)
  assert.match(bad.errors[0], /AC-3/)
})

test('plan: removing audio is explicit, labelled, and expects no audio track', async () => {
  const { plan, warnings } = planConversion({ info: info(), settings: settings({ audio: 'remove' }), capabilities: await caps() })
  assert.deepEqual(plan.audio, { action: 'remove', codec: null })
  assert.equal(plan.expected.audio, null)
  assert.ok(warnings.some((w) => /removed, as you chose/.test(w)))
})

test('plan: a video without audio expects none and does not warn about it', async () => {
  const { plan, warnings } = planConversion({ info: info({ audio: null }), settings: settings(), capabilities: await caps() })
  assert.deepEqual(plan.audio, { action: 'none', codec: null })
  assert.equal(warnings.length, 0)
})

test('plan: extra audio tracks are mentioned, not silently dropped', async () => {
  const { warnings } = planConversion({ info: info({ extraAudio: 2 }), settings: settings(), capabilities: await caps() })
  assert.ok(warnings.some((w) => /2 more audio tracks/.test(w)))
})

test('plan: a preset never asks for more than the source already uses at the same size', async () => {
  const low = info({ video: { ...info().video, bitrate: 500_000 } })
  const { plan, warnings } = planConversion({ info: low, settings: settings({ preset: 'light' }), capabilities: await caps() })
  assert.ok(plan.bitrate <= 450_000)
  assert.ok(warnings.some((w) => /already uses a low bitrate/.test(w)))
})

test('plan: custom bitrate is used as typed and validated', async () => {
  const c = await caps()
  const ok = planConversion({ info: info(), settings: settings({ preset: 'custom', customBitrate: 2500 }), capabilities: c })
  assert.equal(ok.plan.bitrate, 2_500_000)
  const bad = planConversion({ info: info(), settings: settings({ preset: 'custom', customBitrate: 5 }), capabilities: c })
  assert.equal(bad.ok, false)
  assert.match(bad.errors[0], /Custom bitrate/)
})

test('plan: an output format the browser cannot make is refused, never swapped', async () => {
  const c = await caps({ encoders: { video: ['avc'], audio: [] } })
  const { ok, errors } = planConversion({ info: info(), settings: settings({ format: 'webm' }), capabilities: c })
  assert.equal(ok, false)
  assert.match(errors[0], /WebM output is not available/)
})

test('verify: compareOutput accepts a matching output and names every mismatch', () => {
  const expected = { video: { codec: 'avc', width: 1280, height: 720 }, audio: { codec: 'aac' } }
  const good = { video: { codec: 'avc', width: 1280, height: 720 }, audio: { codec: 'aac' }, duration: 10 }
  assert.deepEqual(compareOutput(good, expected, { sourceDuration: 10 }), [])
  assert.deepEqual(compareOutput({ ...good, duration: 10.4 }, expected, { sourceDuration: 10 }), [])

  const problems = (actual, options) => compareOutput(actual, expected, options).join('; ')
  assert.match(problems({ ...good, audio: null }), /audio track is missing/)
  assert.match(problems({ ...good, video: null }), /video track is missing/)
  assert.match(problems({ ...good, video: { ...good.video, codec: 'vp9' } }), /VP9, not the expected H\.264/)
  assert.match(problems({ ...good, video: { ...good.video, width: 640 } }), /640×720/)
  assert.match(problems({ ...good, audio: { codec: 'opus' } }), /Opus, not the expected AAC/)
  assert.match(problems({ ...good, duration: 3 }, { sourceDuration: 10 }), /lasts 3\.0 s/)
  assert.match(problems({ ...good, duration: null }, { sourceDuration: 10 }), /duration could not be read/)
  assert.match(compareOutput(good, { ...expected, audio: null }).join(), /not expected/)
})
