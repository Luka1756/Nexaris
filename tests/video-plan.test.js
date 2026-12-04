import test from 'node:test'
import assert from 'node:assert/strict'
import { detectVideoCapabilities, availableContainers, describeContainer } from '../src/lib/video/capabilities.js'
import { audioChoices, planConversion, videoBlocker } from '../src/lib/video/plan.js'
import { buildVideoFields } from '../src/lib/video/settings.js'
import { compareOutput } from '../src/lib/video/verify.js'
import { createFakeEngine } from './helpers/fake-video-engine.js'

const env = { hasVideoCodecs: () => true, hasAudioDecoder: () => true }
const caps = async (options, environment = env) => detectVideoCapabilities(createFakeEngine(options).engine, environment)
const info = (extra = {}) => ({
  container: 'MP4', duration: 10, extraAudio: 0,
  video: { codec: 'avc', width: 1920, height: 1080, fps: 30, bitrate: 8_000_000, decodable: true },
  audio: { codec: 'aac', channels: 2, sampleRate: 48000, decodable: true },
  ...extra,
})
const settings = (extra = {}) => ({ format: 'mp4', preset: 'balanced', customBitrate: 1500, resolution: 'original', audio: 'keep', ...extra })

test('capabilities: without VideoEncoder and VideoDecoder the browser is unsupported, with the reason', async () => {
  const result = await detectVideoCapabilities(createFakeEngine().engine, { hasVideoCodecs: () => false, hasAudioDecoder: () => false })
  assert.equal(result.supported, false)
  assert.match(result.reason, /VideoEncoder and VideoDecoder/)
})

test('capabilities: AudioDecoder is not required to be supported; it only limits audio re-encoding', async () => {
  const noAudio = await caps({}, { hasVideoCodecs: () => true, hasAudioDecoder: () => false })
  assert.equal(noAudio.supported, true)
  assert.equal(noAudio.audioDecode, false)
  assert.deepEqual(availableContainers(noAudio), ['mp4', 'webm'])
  assert.equal((await caps()).audioDecode, true)
})

test('capabilities: containers are offered only when a video codec can really be encoded', async () => {
  const both = await caps()
  assert.deepEqual(availableContainers(both), ['mp4', 'webm'])
  assert.equal(both.containers.mp4.videoCodec, 'avc')
  assert.equal(both.containers.webm.videoCodec, 'vp9')
  assert.deepEqual(both.containers.mp4.audioEncode, [], 'AAC is not encodable in this fake browser, and Opus is never a re-encode target for MP4')
  assert.deepEqual(both.containers.webm.audioEncode, ['opus'])
  assert.ok(both.containers.mp4.audioCopy.includes('aac'), 'but AAC can be copied into MP4')
  assert.deepEqual(both.containers.mp4.audioCompatible, ['aac', 'mp3'])
  assert.deepEqual(both.containers.webm.audioCompatible, ['opus', 'vorbis'])
  assert.ok(both.containers.mp4.audioCopy.includes('opus') && !both.containers.mp4.audioCompatible.includes('opus'), 'Opus can be held by MP4 but is not a compatible copy')
  const withAac = await caps({ encoders: { video: ['avc', 'vp9'], audio: ['opus', 'aac'] } })
  assert.deepEqual(withAac.containers.mp4.audioEncode, ['aac'])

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
  assert.match(errors[0], /choose MP4 output, which keeps it as it is/, 'points to the format that can hold it')
  assert.match(errors[0], /cannot hold/)
  assert.match(errors[0], /cannot encode Opus/)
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

// ── Audio policy for MP4 and WebM ────────────────────────────────────────────

const AAC_ENCODER = { encoders: { video: ['avc', 'vp9'], audio: ['opus', 'aac'] } }
const withAudio = (codec, extra = {}) => info({ audio: { codec, channels: 2, sampleRate: 48000, decodable: true, ...extra } })

test('audio policy: AAC and MP3 are copied into MP4, with or without an AAC encoder', async () => {
  for (const c of [await caps(), await caps(AAC_ENCODER)]) {
    for (const codec of ['aac', 'mp3']) {
      const { ok, plan, warnings } = planConversion({ info: withAudio(codec), settings: settings(), capabilities: c })
      assert.ok(ok)
      assert.deepEqual(plan.audio, { action: 'copy', codec })
      assert.equal(warnings.length, 0, `${codec} needs no warning`)
    }
  }
})

test('audio policy: Opus or FLAC into MP4 is re-encoded to AAC when the browser can, and says so', async () => {
  const c = await caps(AAC_ENCODER)
  for (const [codec, label] of [['opus', 'Opus'], ['flac', 'FLAC']]) {
    const { ok, plan, warnings } = planConversion({ info: withAudio(codec), settings: settings(), capabilities: c })
    assert.ok(ok, codec)
    assert.deepEqual(plan.audio, { action: 'transcode', codec: 'aac' })
    assert.deepEqual(plan.expected.audio, { codec: 'aac' }, 'the output is verified to contain AAC')
    assert.ok(warnings.some((w) => w.includes(label) && /players often cannot play/.test(w) && /re-encoded to AAC/.test(w)), warnings.join())
  }
})

test('audio policy: without an AAC encoder, Opus or FLAC into MP4 is not repackaged silently', async () => {
  const c = await caps() // no AAC encoder
  for (const [codec, label] of [['opus', 'Opus'], ['flac', 'FLAC']]) {
    const planned = planConversion({ info: withAudio(codec), settings: settings(), capabilities: c })
    assert.equal(planned.ok, false, codec)
    const text = planned.errors.join(' ')
    assert.match(text, new RegExp(`audio in this video is ${label}`))
    assert.match(text, /cannot encode AAC/)
    assert.match(text, /remove the audio/)
    assert.match(text, /anyway/, 'offers keeping it explicitly')
    assert.equal(/choose WebM output/.test(text), codec === 'opus', 'WebM is suggested only where it can really hold the audio')
  }
})

test('audio policy: the user can explicitly keep Opus in MP4, with a plain warning, and it is verified as Opus', async () => {
  const c = await caps()
  const { ok, plan, warnings } = planConversion({ info: withAudio('opus'), settings: settings({ audio: 'copy-anyway' }), capabilities: c })
  assert.ok(ok)
  assert.deepEqual(plan.audio, { action: 'copy', codec: 'opus' })
  assert.deepEqual(plan.expected.audio, { codec: 'opus' })
  assert.ok(warnings.some((w) => /as you chose/.test(w) && /may be missing/.test(w) && /WebM output keeps it/.test(w)), warnings.join())
})

test('audio policy: removing audio is always available and explicit', async () => {
  const { ok, plan, warnings } = planConversion({ info: withAudio('opus'), settings: settings({ audio: 'remove' }), capabilities: await caps() })
  assert.ok(ok)
  assert.equal(plan.audio.action, 'remove')
  assert.ok(warnings.some((w) => /removed, as you chose/.test(w)))
})

test('audio policy: choices offered follow the file, the format and the browser', async () => {
  const values = (options) => options.map((o) => o.value)
  const noAac = await caps()
  const aac = await caps(AAC_ENCODER)
  assert.deepEqual(values(audioChoices({ info: withAudio('aac'), format: 'mp4', capabilities: noAac })), ['keep', 'remove'])
  assert.deepEqual(values(audioChoices({ info: withAudio('opus'), format: 'mp4', capabilities: noAac })), ['keep', 'copy-anyway', 'remove'])
  assert.deepEqual(values(audioChoices({ info: withAudio('flac'), format: 'mp4', capabilities: noAac })), ['keep', 'copy-anyway', 'remove'])
  assert.deepEqual(values(audioChoices({ info: withAudio('opus'), format: 'mp4', capabilities: aac })), ['keep', 'remove'], 'not needed when AAC can be encoded')
  assert.deepEqual(values(audioChoices({ info: withAudio('opus'), format: 'webm', capabilities: noAac })), ['keep', 'remove'])
  assert.deepEqual(values(audioChoices({ info: info({ audio: null }), format: 'mp4', capabilities: noAac })), ['keep', 'remove'])
  assert.match(audioChoices({ info: withAudio('opus'), format: 'mp4', capabilities: noAac })[1].label, /Opus audio as it is, anyway/)
})

test('audio policy: the MP4 format help describes AAC, not Opus, as MP4 audio', async () => {
  const noAac = describeContainer(await caps(), 'mp4')
  assert.match(noAac, /AAC and MP3 audio is kept as it is/)
  assert.match(noAac, /cannot be re-encoded in this browser/)
  assert.doesNotMatch(noAac, /Opus audio can be encoded/)
  assert.match(describeContainer(await caps(AAC_ENCODER), 'mp4'), /other audio is re-encoded to AAC/)
  assert.match(describeContainer(await caps(), 'webm'), /Opus and Vorbis audio is kept as it is; other audio is re-encoded to Opus/)
})

// ── Capability gate: each path needs only what it uses ──────────────────────

test('gate: with video codecs but no AudioDecoder, video-only and audio-copy paths still work', async () => {
  const c = await caps(AAC_ENCODER, { hasVideoCodecs: () => true, hasAudioDecoder: () => false })
  const undecodable = (codec) => withAudio(codec, { decodable: false }) // what the probe reports without AudioDecoder
  const copyAac = planConversion({ info: undecodable('aac'), settings: settings(), capabilities: c })
  assert.ok(copyAac.ok, copyAac.errors.join())
  assert.equal(copyAac.plan.audio.action, 'copy')
  const copyOpusToWebm = planConversion({ info: undecodable('opus'), settings: settings({ format: 'webm' }), capabilities: c })
  assert.ok(copyOpusToWebm.ok)
  assert.equal(copyOpusToWebm.plan.audio.action, 'copy')
  const silent = planConversion({ info: info({ audio: null }), settings: settings(), capabilities: c })
  assert.ok(silent.ok)
  const removed = planConversion({ info: undecodable('flac'), settings: settings({ audio: 'remove' }), capabilities: c })
  assert.ok(removed.ok)
})

test('gate: without AudioDecoder, paths that must re-encode audio are refused with that specific reason', async () => {
  const c = await caps(AAC_ENCODER, { hasVideoCodecs: () => true, hasAudioDecoder: () => false })
  for (const [codec, format] of [['opus', 'mp4'], ['aac', 'webm']]) {
    // Even if the file claimed to be decodable, the capability is what counts.
    const planned = planConversion({ info: withAudio(codec), settings: settings({ format }), capabilities: c })
    assert.equal(planned.ok, false, `${codec} to ${format}`)
    assert.match(planned.errors[0], /no AudioDecoder/)
    assert.match(planned.errors[0], /remove the audio/)
  }
})

test('gate: audio that cannot be decoded for another reason says so', async () => {
  const planned = planConversion({ info: withAudio('opus', { decodable: false }), settings: settings(), capabilities: await caps(AAC_ENCODER) })
  assert.equal(planned.ok, false)
  assert.match(planned.errors[0], /cannot decode it/)
})

// ── Video blockers and the settings help text ───────────────────────────────

test('videoBlocker explains video problems without needing settings, and is empty for a good video', () => {
  assert.equal(videoBlocker(info()), '')
  assert.match(videoBlocker(info({ video: null })), /no video track/)
  assert.match(videoBlocker(info({ video: { ...info().video, codec: 'hevc', decodable: false } })), /H\.265 \(HEVC\)/)
  assert.match(videoBlocker(info({ video: { ...info().video, width: 0, height: 0 } })), /picture size/)
})

test('Size help text reflects whether a video has been added', async () => {
  const c = await caps()
  const help = (size) => buildVideoFields(c, { sizeOf: () => size }).find((f) => f.id === 'resolution').help({})
  assert.match(help(null), /^Add a video to choose a smaller size/)
  assert.doesNotMatch(help({ width: 1920, height: 1080 }), /Add a video/)
  assert.match(help({ width: 1920, height: 1080 }), /Only sizes smaller than this video/)
  assert.match(help({ width: 320, height: 180 }), /320×180, already as small as the sizes offered/)
})

test('the audio field help shows the plan\'s audio errors and warnings for the current file', async () => {
  const c = await caps()
  const field = (notes) => buildVideoFields(c, { notesFor: () => notes }).find((f) => f.id === 'audio')
  assert.equal(field(['The audio in this video is Opus, which MP4 players often cannot play.']).help({ audio: 'keep' }), 'The audio in this video is Opus, which MP4 players often cannot play.')
  assert.match(field([]).help({ audio: 'keep' }), /copied unchanged/)
  assert.match(field([]).help({ audio: 'remove' }), /no sound/)
})
