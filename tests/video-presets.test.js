import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_BITRATE_KBPS, MIN_BITRATE_KBPS, bitrateForPreset, outputDimensions, resolutionOptions, validateCustomBitrate } from '../src/lib/video/presets.js'

test('presets map to bitrates by bits per pixel, and stronger means fewer bits', () => {
  const at = (preset, extra = {}) => bitrateForPreset({ preset, width: 1280, height: 720, fps: 30, ...extra })
  const [light, balanced, strong] = [at('light'), at('balanced'), at('strong')]
  assert.ok(light > balanced && balanced > strong)
  assert.equal(balanced, Math.round((0.065 * 1280 * 720 * 30) / 1000) * 1000)
  assert.equal(bitrateForPreset({ preset: 'custom', width: 1280, height: 720, fps: 30 }), null)
  assert.equal(bitrateForPreset({ preset: 'nope', width: 1280, height: 720 }), null)
})

test('bitrate scales with pixels and frame rate, VP9 needs less than H.264, and results are clamped', () => {
  const base = { preset: 'balanced', width: 1280, height: 720, fps: 30 }
  assert.ok(bitrateForPreset({ ...base, width: 1920, height: 1080 }) > bitrateForPreset(base))
  assert.ok(bitrateForPreset({ ...base, fps: 60 }) > bitrateForPreset(base))
  assert.ok(bitrateForPreset({ ...base, codec: 'vp9' }) < bitrateForPreset(base))
  assert.equal(bitrateForPreset({ ...base, width: 16, height: 16 }), MIN_BITRATE_KBPS * 1000)
  assert.equal(bitrateForPreset({ preset: 'light', width: 7680, height: 4320, fps: 60 }), MAX_BITRATE_KBPS * 1000)
  // An unknown frame rate falls back to 30, and an absurd one is clamped.
  assert.equal(bitrateForPreset({ ...base, fps: null }), bitrateForPreset(base))
  assert.equal(bitrateForPreset({ ...base, fps: 1000 }), bitrateForPreset({ ...base, fps: 60 }))
})

test('custom bitrate validation', () => {
  assert.equal(validateCustomBitrate(1500), '')
  assert.equal(validateCustomBitrate(MIN_BITRATE_KBPS), '')
  assert.equal(validateCustomBitrate(MAX_BITRATE_KBPS), '')
  for (const bad of [null, undefined, '', NaN, 12.5, MIN_BITRATE_KBPS - 1, MAX_BITRATE_KBPS + 1, Infinity]) {
    assert.notEqual(validateCustomBitrate(bad), '', String(bad))
  }
})

test('resolution options offer only sizes smaller than the source, by the shorter side', () => {
  const values = (w, h) => resolutionOptions(w, h).map((o) => o.value)
  assert.deepEqual(values(3840, 2160), ['original', '1080', '720', '480', '360'])
  assert.deepEqual(values(1920, 1080), ['original', '720', '480', '360'])
  assert.deepEqual(values(1280, 720), ['original', '480', '360'])
  assert.deepEqual(values(1080, 1920), ['original', '720', '480', '360'], 'portrait uses its shorter side')
  assert.deepEqual(values(320, 180), ['original'])
  assert.deepEqual(values(0, 0), ['original'], 'unknown size offers only the original')
  assert.match(resolutionOptions(1280, 720)[0].label, /1280×720/)
})

test('output dimensions keep the aspect ratio, stay even and never upscale', () => {
  assert.deepEqual(outputDimensions(1920, 1080, '720'), { width: 1280, height: 720, scaled: true })
  assert.deepEqual(outputDimensions(1080, 1920, '720'), { width: 720, height: 1280, scaled: true })
  assert.deepEqual(outputDimensions(1920, 1080, 'original'), { width: 1920, height: 1080, scaled: false })
  // Not smaller than the source: unchanged.
  assert.deepEqual(outputDimensions(640, 360, '720'), { width: 640, height: 360, scaled: false })
  assert.deepEqual(outputDimensions(640, 360, '360'), { width: 640, height: 360, scaled: false })
  // An odd result is rounded to even, and the shape stays close to the source's.
  for (const [w, h] of [[1918, 1078], [1366, 768], [854, 480], [2559, 1439]]) {
    const out = outputDimensions(w, h, '360')
    assert.equal(out.width % 2, 0)
    assert.equal(out.height % 2, 0)
    assert.ok(Math.abs(out.width / out.height - w / h) < 0.02, `${w}x${h} -> ${out.width}x${out.height}`)
  }
  assert.deepEqual(outputDimensions(1281, 721, 'original'), { width: 1282, height: 722, scaled: false })
})
