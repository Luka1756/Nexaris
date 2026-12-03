// Presets, bitrates and output sizes. Pure functions, no browser APIs.
//
// WebCodecs encoders are steered by a target bitrate, not by a constant-quality (CRF) setting, so
// each preset is a number of bits per pixel per frame. The bitrate for a video is
//
//   bits per pixel x width x height x frames per second x codec factor
//
// The encoder treats it as a target, not a promise: easy footage often comes out smaller and hard
// footage can come out larger. That is why the result is always measured against the original.

export const PRESETS = {
  light: { bitsPerPixel: 0.1, label: 'Light compression' },
  balanced: { bitsPerPixel: 0.065, label: 'Balanced compression' },
  strong: { bitsPerPixel: 0.04, label: 'Strong compression' },
}

export const PRESET_IDS = [...Object.keys(PRESETS), 'custom']

/** Newer codecs need fewer bits for similar detail; VP8 needs more than H.264. */
export const CODEC_FACTOR = { avc: 1, vp9: 0.8, vp8: 1.25 }

export const MIN_BITRATE_KBPS = 100
export const MAX_BITRATE_KBPS = 50000
export const DEFAULT_FPS = 30
const FPS_RANGE = [10, 60]

/** The sizes offered, by the shorter side of the picture (so a portrait 1080x1920 video is "1080p"). */
export const RESOLUTION_STEPS = [1080, 720, 480, 360]

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

/** Target video bitrate in bits per second for a preset, or null for an unknown preset. */
export function bitrateForPreset({ preset, width, height, fps, codec = 'avc' }) {
  const spec = PRESETS[preset]
  if (!spec || !(width > 0) || !(height > 0)) return null
  const rate = Number.isFinite(fps) && fps > 0 ? clamp(fps, ...FPS_RANGE) : DEFAULT_FPS
  const raw = spec.bitsPerPixel * width * height * rate * (CODEC_FACTOR[codec] ?? 1)
  return clamp(Math.round(raw / 1000), MIN_BITRATE_KBPS, MAX_BITRATE_KBPS) * 1000
}

/** Validates a custom bitrate typed in kilobits per second. Returns an error message or ''. */
export function validateCustomBitrate(kbps) {
  if (kbps === null || kbps === undefined || kbps === '') return 'Enter a bitrate in kbps.'
  if (!Number.isFinite(kbps) || !Number.isInteger(kbps)) return 'Enter a whole number of kbps.'
  if (kbps < MIN_BITRATE_KBPS) return `Must be at least ${MIN_BITRATE_KBPS} kbps.`
  if (kbps > MAX_BITRATE_KBPS) return `Must be at most ${MAX_BITRATE_KBPS} kbps.`
  return ''
}

/** Resolution choices for a source: always "original", plus every step that is smaller than the source. */
export function resolutionOptions(width, height) {
  const short = Math.min(width, height)
  const options = [{ value: 'original', label: width > 0 ? `Original (${width}×${height})` : 'Original' }]
  if (!(short > 0)) return options
  for (const step of RESOLUTION_STEPS) if (step < short) options.push({ value: String(step), label: `${step}p` })
  return options
}

const even = (value) => Math.max(2, Math.round(value / 2) * 2)

/**
 * The output picture size. `resolution` is 'original' or a step such as '720' (shorter side).
 * The aspect ratio is kept, both sides are even (H.264 needs that), and a video is never enlarged:
 * a step that is not smaller than the source leaves it at its original size.
 */
export function outputDimensions(width, height, resolution = 'original') {
  const short = Math.min(width, height)
  const target = Number(resolution)
  if (resolution === 'original' || !Number.isFinite(target) || !(target < short)) {
    return { width: even(width), height: even(height), scaled: false }
  }
  const scale = target / short
  return { width: even(width * scale), height: even(height * scale), scaled: true }
}
