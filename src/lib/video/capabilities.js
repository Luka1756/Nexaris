// What this browser can really do with video, found by asking it (never by guessing from the user agent).
//
//   detectVideoCapabilities(engine, env) -> {
//     supported, reason,
//     containers: { mp4: { available, videoCodec, audioCopy: [...], audioEncode: [...] }, webm: { ... } },
//   }
//
// `audioCopy` are the audio codecs the container can hold (they can be copied without encoding);
// `audioEncode` are the ones this browser can encode. A browser that decodes AAC but cannot encode it
// can still keep AAC in an MP4 by copying it.

import { CONTAINERS, codecName } from './formats.js'

// Video codecs tried for each container, best first.
const VIDEO_CANDIDATES = { mp4: ['avc'], webm: ['vp9', 'vp8'] }
const AUDIO_CANDIDATES = ['opus', 'aac']

export const browserEnv = {
  hasWebCodecs: () =>
    typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined' && typeof AudioDecoder !== 'undefined',
}

export async function detectVideoCapabilities(engine, env = browserEnv) {
  if (!env.hasWebCodecs()) {
    return {
      supported: false,
      reason: 'This browser does not support WebCodecs, which the Video Compressor needs. Try a current version of Chrome, Edge, Firefox or Safari.',
      containers: {},
    }
  }

  let encodableVideo = []
  let encodableAudio = []
  try {
    encodableVideo = await engine.getEncodableVideoCodecs(['avc', 'vp9', 'vp8'])
    encodableAudio = await engine.getEncodableAudioCodecs(AUDIO_CANDIDATES)
  } catch {
    // A browser that throws here cannot encode; fall through with empty lists.
  }

  const formats = { mp4: new engine.Mp4OutputFormat(), webm: new engine.WebMOutputFormat() }
  const containers = {}
  for (const id of Object.keys(CONTAINERS)) {
    const holdsVideo = formats[id].getSupportedVideoCodecs()
    const holdsAudio = formats[id].getSupportedAudioCodecs()
    const videoCodec = VIDEO_CANDIDATES[id].find((codec) => encodableVideo.includes(codec) && holdsVideo.includes(codec)) ?? null
    containers[id] = {
      available: videoCodec !== null,
      videoCodec,
      audioCopy: holdsAudio,
      audioEncode: AUDIO_CANDIDATES.filter((codec) => encodableAudio.includes(codec) && holdsAudio.includes(codec)),
    }
  }

  const any = Object.values(containers).some((c) => c.available)
  return {
    supported: any,
    reason: any ? '' : 'This browser cannot encode H.264 or VP9/VP8 video, so it cannot compress videos here.',
    containers,
  }
}

/** The container ids that can really be produced here, in display order. */
export const availableContainers = (capabilities) =>
  Object.keys(CONTAINERS).filter((id) => capabilities.containers?.[id]?.available)

/** One line about a container's codecs, for the settings help text. */
export function describeContainer(capabilities, id) {
  const c = capabilities.containers?.[id]
  if (!c?.available) return `${CONTAINERS[id].name} is not available in this browser.`
  const audio = c.audioEncode.length ? `${c.audioEncode.map(codecName).join(' or ')} audio can be encoded` : 'audio can only be copied, not re-encoded'
  return `${CONTAINERS[id].name}: ${codecName(c.videoCodec)} video; ${audio}.`
}
