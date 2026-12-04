// Decides, before any encoding, exactly what the output will contain, and what it must contain for
// the result to count as complete. Pure: it takes the inspected file, the settings and the browser's
// capabilities, and returns a plan or a list of reasons it cannot be done. Nothing here touches the browser.
//
// The rule behind it: a track is never dropped by accident. Audio is copied, re-encoded, or removed
// only because the plan says so, and the plan says so in words the user can read before pressing Compress.

import { CONTAINERS, codecName } from './formats.js'
import { bitrateForPreset, outputDimensions, validateCustomBitrate } from './presets.js'

/** The share of the original video bitrate a preset may use at an unchanged size (a preset above that cannot save space). */
const SAME_SIZE_BITRATE_CAP = 0.9

/** Why the video track alone rules out compression, or '' when it does not. Does not depend on the settings. */
export function videoBlocker(info) {
  const video = info.video
  if (!video) return 'This file has no video track, so there is nothing to compress.'
  if (!video.decodable) {
    return video.codec === 'hevc'
      ? 'This video uses H.265 (HEVC), which this browser cannot decode, so it cannot be compressed here. Try a different browser, or convert the video to H.264 first.'
      : video.codec
        ? `This video uses ${codecName(video.codec)}, which this browser cannot decode, so it cannot be compressed here.`
        : 'The video codec could not be identified, so this video cannot be compressed here.'
  }
  if (!(video.width > 0 && video.height > 0)) return 'The picture size of this video could not be read.'
  return ''
}

/**
 * The audio choices to offer for this file and output format. "Keep audio" and "Remove audio" are always
 * there; "keep anyway" appears only when the audio cannot be kept in a compatible form and cannot be
 * re-encoded, so the user can make an informed choice instead of the tool deciding.
 */
export function audioChoices({ info, format, capabilities }) {
  const choices = [
    { value: 'keep', label: 'Keep audio' },
    { value: 'remove', label: 'Remove audio (video only)' },
  ]
  const container = capabilities?.containers?.[format]
  const audio = info?.audio
  if (container && audio && !container.audioCompatible.includes(audio.codec) && container.audioCopy.includes(audio.codec) && !canReencode(container, audio, capabilities)) {
    choices.splice(1, 0, { value: 'copy-anyway', label: `Keep ${codecName(audio.codec)} audio as it is, anyway` })
  }
  return choices
}

/** Why the container is not a good home for this audio: it cannot hold it at all, or players often cannot play it. */
const problem = (container, codec, containerName) =>
  container.audioCopy.includes(codec) ? `${containerName} players often cannot play` : `${containerName} cannot hold`

const canReencode = (container, audio, capabilities) => container.audioEncode.length > 0 && audio.decodable && capabilities.audioDecode !== false

/**
 * settings: { format: 'mp4'|'webm', preset, customBitrate (kbps), resolution, audio: 'keep'|'remove' }
 * Returns { ok, errors: [text], warnings: [text], plan }.
 */
export function planConversion({ info, settings, capabilities }) {
  const errors = []
  const warnings = []
  const fail = (text) => errors.push(text)

  if (!capabilities?.supported) {
    fail(capabilities?.reason || 'This browser cannot compress video.')
    return { ok: false, errors, warnings, plan: null }
  }
  const container = capabilities.containers[settings.format]
  const containerName = CONTAINERS[settings.format]?.name ?? String(settings.format)
  if (!container?.available) {
    fail(`${containerName} output is not available in this browser.`)
    return { ok: false, errors, warnings, plan: null }
  }

  // ── Video ────────────────────────────────────────────────
  const video = info.video
  const blocker = videoBlocker(info)
  if (blocker) {
    fail(blocker)
    return { ok: false, errors, warnings, plan: null }
  }

  const dims = outputDimensions(video.width, video.height, settings.resolution)
  if (settings.resolution !== 'original' && !dims.scaled) {
    warnings.push('The chosen size is not smaller than this video, so it keeps its original size.')
  }

  let bitrate
  if (settings.preset === 'custom') {
    const problem = validateCustomBitrate(settings.customBitrate)
    if (problem) fail(`Custom bitrate: ${problem}`)
    bitrate = Math.round(settings.customBitrate * 1000)
  } else {
    bitrate = bitrateForPreset({ preset: settings.preset, width: dims.width, height: dims.height, fps: video.fps, codec: container.videoCodec })
    if (bitrate === null) fail('Choose a compression preset.')
    if (bitrate !== null && !dims.scaled && video.bitrate) {
      const cap = Math.round((video.bitrate * SAME_SIZE_BITRATE_CAP) / 1000) * 1000
      if (bitrate > cap) {
        bitrate = Math.max(cap, 100000)
        warnings.push('This video already uses a low bitrate, so the preset was lowered to stay under the original. It may still not get smaller.')
      }
    }
  }

  // ── Audio ────────────────────────────────────────────────
  // Policy: audio the container's players handle well is copied as it is. Audio that the container can
  // hold but players often cannot play (Opus or FLAC in MP4) is re-encoded to the container's standard
  // codec when this browser can, and otherwise the user decides: another format, keeping it anyway, or
  // removing it. It is never repackaged or dropped without that being said.
  let audio
  if (settings.audio === 'remove') {
    audio = { action: 'remove', codec: null }
    if (info.audio) warnings.push('Audio will be removed, as you chose. The result will have no sound.')
  } else if (!info.audio) {
    audio = { action: 'none', codec: null }
  } else if (container.audioCompatible.includes(info.audio.codec) && settings.audio !== 'copy-anyway') {
    audio = { action: 'copy', codec: info.audio.codec }
  } else if (settings.audio === 'copy-anyway' && container.audioCopy.includes(info.audio.codec)) {
    audio = { action: 'copy', codec: info.audio.codec }
    if (!container.audioCompatible.includes(info.audio.codec)) {
      const safer = Object.keys(CONTAINERS).find((id) => id !== settings.format && capabilities.containers[id]?.available && capabilities.containers[id].audioCompatible.includes(info.audio.codec))
      warnings.push(
        `${codecName(info.audio.codec)} audio is kept as it is, as you chose. Many ${containerName} players and devices cannot play ${codecName(info.audio.codec)} in ${containerName}, so the sound may be missing there.` +
          (safer ? ` ${CONTAINERS[safer].name} output keeps it without that risk.` : ''),
      )
    }
  } else if (canReencode(container, info.audio, capabilities)) {
    audio = { action: 'transcode', codec: container.audioEncode[0] }
    warnings.push(`The audio is ${codecName(info.audio.codec)}, which ${problem(container, info.audio.codec, containerName)}. It will be re-encoded to ${codecName(audio.codec)}.`)
  } else {
    const target = container.audioEncode.length > 0 ? null : (settings.format === 'mp4' ? 'AAC' : 'Opus')
    const why = !capabilities.audioDecode
      ? 'this browser cannot decode audio (it has no AudioDecoder)'
      : !info.audio.decodable
        ? 'this browser cannot decode it'
        : `this browser cannot encode ${target}`
    const options = []
    const other = Object.keys(CONTAINERS).find((id) => id !== settings.format && capabilities.containers[id]?.available && capabilities.containers[id].audioCompatible.includes(info.audio.codec))
    if (other) options.push(`choose ${CONTAINERS[other].name} output, which keeps it as it is`)
    if (container.audioCopy.includes(info.audio.codec)) options.push(`choose “Keep ${codecName(info.audio.codec)} audio as it is, anyway” (it may be silent in some players)`)
    options.push('remove the audio to get a video-only file')
    fail(
      `The audio in this video is ${codecName(info.audio.codec)}, which ${problem(container, info.audio.codec, containerName)}, and ${why}, so it cannot be converted. You can ${options.join(', or ')}.`,
    )
  }
  if (info.extraAudio > 0 && settings.audio !== 'remove') {
    warnings.push(`This video has ${info.extraAudio} more audio track${info.extraAudio === 1 ? '' : 's'}. Only the main one is kept.`)
  }

  if (errors.length > 0) return { ok: false, errors, warnings, plan: null }

  return {
    ok: true,
    errors,
    warnings,
    plan: {
      container: settings.format,
      videoCodec: container.videoCodec,
      width: dims.width,
      height: dims.height,
      bitrate,
      audio,
      // What the finished file must contain. verify.js checks the real output against this.
      expected: {
        video: { codec: container.videoCodec, width: dims.width, height: dims.height },
        audio: audio.codec ? { codec: audio.codec } : null,
      },
    },
  }
}

/** One sentence describing the plan, shown before and after processing. */
export function describePlan(plan) {
  const audio =
    plan.audio.action === 'copy' ? `${codecName(plan.audio.codec)} audio kept as it is`
    : plan.audio.action === 'transcode' ? `audio re-encoded to ${codecName(plan.audio.codec)}`
    : plan.audio.action === 'remove' ? 'audio removed'
    : 'no audio track'
  return `${CONTAINERS[plan.container].name} (${codecName(plan.videoCodec)}, ${audio})`
}
