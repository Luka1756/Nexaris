// Reads a video file's tracks without decoding it, and turns the engine's errors into messages
// a person can act on.

import { ToolError } from '../../utils/errors.js'
import { codecName } from './formats.js'

/** Maps whatever the engine threw to a ToolError, or returns the error unchanged if it is already one. */
export function toToolError(error, engine) {
  if (error instanceof ToolError || error?.name === 'AbortError') return error
  if (error instanceof engine?.UnsupportedInputFormatError || error?.name === 'UnsupportedInputFormatError') {
    return new ToolError('This file is not a readable MP4 or WebM video. It may be damaged, or in a different format.')
  }
  const text = String(error?.message ?? '')
  if (/moov|incomplete|truncat|unexpected end|invalid/i.test(text)) {
    return new ToolError('This video looks damaged or incomplete (for example a recording that was cut short), so it cannot be read.')
  }
  return error
}

/**
 * Inspects a File. Returns
 *   { container, video: { codec, width, height, fps, bitrate, decodable } | null,
 *     audio: { codec, channels, sampleRate, decodable } | null, extraAudio, duration }
 * Anything that cannot be determined is null, so the caller can say so instead of inventing a value.
 */
export async function inspectVideoFile(file, engine) {
  const input = new engine.Input({ source: new engine.BlobSource(file), formats: [engine.MP4, engine.WEBM] })
  try {
    const format = await input.getFormat()
    const videoTrack = await input.getPrimaryVideoTrack()
    const audioTracks = await input.getAudioTracks()
    const audioTrack = await input.getPrimaryAudioTrack()
    const duration = await input.computeDuration().catch(() => null)

    let video = null
    if (videoTrack) {
      const stats = await videoTrack.computePacketStats(120).catch(() => null)
      video = {
        codec: videoTrack.codec,
        width: videoTrack.displayWidth,
        height: videoTrack.displayHeight,
        fps: Number.isFinite(stats?.averagePacketRate) ? stats.averagePacketRate : null,
        bitrate: Number.isFinite(stats?.averageBitrate) ? stats.averageBitrate : null,
        decodable: videoTrack.codec ? await videoTrack.canDecode().catch(() => false) : false,
      }
    }
    const audio = audioTrack
      ? {
          codec: audioTrack.codec,
          channels: audioTrack.numberOfChannels,
          sampleRate: audioTrack.sampleRate,
          decodable: audioTrack.codec ? await audioTrack.canDecode().catch(() => false) : false,
        }
      : null

    return {
      container: format?.name ?? null,
      video,
      audio,
      extraAudio: Math.max(0, audioTracks.length - 1),
      duration: Number.isFinite(duration) ? duration : null,
    }
  } catch (error) {
    throw toToolError(error, engine)
  } finally {
    input.dispose()
  }
}

/** A short line for a file's tracks, such as "MP4 · H.264 1920×1080 · AAC · 0:30". Unknown parts are said to be unknown. */
export function describeInfo(info) {
  const time = info.duration === null ? 'duration unknown' : formatDuration(info.duration)
  const video = info.video
    ? `${codecName(info.video.codec)} ${info.video.width && info.video.height ? `${info.video.width}×${info.video.height}` : 'size unknown'}`
    : 'no video track'
  const audio = info.audio ? codecName(info.audio.codec) : 'no audio'
  return `${info.container ?? 'container unknown'} · ${video} · ${audio} · ${time}`
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}
