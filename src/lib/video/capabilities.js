// What this browser can really do with video, found by asking it (never by guessing from the user agent).
//
//   detectVideoCapabilities(engine, env) -> {
//     supported, reason, audioDecode,
//     containers: { mp4: { available, videoCodec, audioCopy, audioCompatible, audioEncode }, webm: { ... } },
//   }
//
// Each processing path needs only what it uses:
//   - video re-encoding needs VideoEncoder and VideoDecoder (the browser as a whole is refused without them);
//   - copying audio needs nothing from WebCodecs (the compressed audio is moved as it is);
//   - re-encoding audio needs AudioDecoder and AudioEncoder, so a browser without them can still
//     compress video and keep audio that the container accepts; only the re-encode paths are refused.
//
// `audioCopy` are the codecs the container can hold. `audioCompatible` is the subset players
// handle well (AAC and MP3 in MP4; Opus and Vorbis in WebM); anything else can be held but is not
// copied without the user's say-so (see plan.js). `audioEncode` are the codecs this browser can
// encode, limited to the compatible target for each container.

import { CONTAINERS, codecName } from './formats.js'

// Video codecs tried for each container, best first.
const VIDEO_CANDIDATES = { mp4: ['avc'], webm: ['vp9', 'vp8'] }
// The audio each container is re-encoded to when its audio cannot be kept as it is.
const AUDIO_TARGETS = { mp4: ['aac'], webm: ['opus'] }
const AUDIO_COMPATIBLE = { mp4: ['aac', 'mp3'], webm: ['opus', 'vorbis'] }

export const browserEnv = {
  hasVideoCodecs: () => typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined',
  hasAudioDecoder: () => typeof AudioDecoder !== 'undefined',
}

export async function detectVideoCapabilities(engine, env = browserEnv) {
  if (!env.hasVideoCodecs()) {
    return {
      supported: false,
      reason: 'This browser does not support the video part of WebCodecs (VideoEncoder and VideoDecoder), which the Video Compressor needs. Try a current version of Chrome, Edge or Firefox, or Safari 16.4 or later.',
      audioDecode: false,
      containers: {},
    }
  }

  let encodableVideo = []
  let encodableAudio = []
  try {
    encodableVideo = await engine.getEncodableVideoCodecs(['avc', 'vp9', 'vp8'])
    encodableAudio = await engine.getEncodableAudioCodecs(['opus', 'aac'])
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
      audioCompatible: AUDIO_COMPATIBLE[id].filter((codec) => holdsAudio.includes(codec)),
      audioEncode: AUDIO_TARGETS[id].filter((codec) => encodableAudio.includes(codec) && holdsAudio.includes(codec)),
    }
  }

  const any = Object.values(containers).some((c) => c.available)
  return {
    supported: any,
    reason: any ? '' : 'This browser cannot encode H.264 or VP9/VP8 video, so it cannot compress videos here.',
    audioDecode: env.hasAudioDecoder(),
    containers,
  }
}

/** The container ids that can really be produced here, in display order. */
export const availableContainers = (capabilities) =>
  Object.keys(CONTAINERS).filter((id) => capabilities.containers?.[id]?.available)

/** What this browser can do for a container's audio, in one sentence for the settings help. */
export function describeContainer(capabilities, id) {
  const c = capabilities.containers?.[id]
  const name = CONTAINERS[id].name
  if (!c?.available) return `${name} is not available in this browser.`
  const keeps = c.audioCompatible.map(codecName).join(' and ')
  const target = AUDIO_TARGETS[id].map(codecName).join(' or ')
  const reencode = c.audioEncode.length > 0 && capabilities.audioDecode
  const other = reencode
    ? `other audio is re-encoded to ${target}`
    : `other audio cannot be re-encoded in this browser, so you are asked what to do with it`
  return `${name}: ${codecName(c.videoCodec)} video. ${keeps} audio is kept as it is; ${other}.`
}
