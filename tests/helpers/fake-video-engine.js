// A stand-in for Mediabunny that runs in Node, so the video pipeline's decisions (planning, track
// checks, the size safeguard, cancel, cleanup) can be tested without a browser. It does not encode
// anything: a "video file" here is JSON describing its tracks, padded to a chosen size, and a
// conversion writes a new such file. Real encoding is covered by the browser tests.

export function fakeVideoFile(desc, { bytes = 5000, name = 'clip.mp4', type = 'video/mp4' } = {}) {
  const base = {
    container: 'MP4',
    duration: 10,
    video: { codec: 'avc', width: 1280, height: 720, fps: 30, bitrate: 4_000_000, decodable: true },
    audio: { codec: 'aac', channels: 2, sampleRate: 48000, decodable: true },
    audioTracks: 1,
    ...desc,
  }
  const json = JSON.stringify(base)
  return new File([json + ' '.repeat(Math.max(0, bytes - json.length))], name, { type })
}

export class FakeCanceled extends Error {
  constructor() { super('canceled'); this.name = 'ConversionCanceledError' }
}

export function createFakeEngine({
  outputBytes = 1000,
  encodable = true,
  tamper = null, // (description) => description, to simulate an output with a track missing or wrong
  discard = [], // [{ reason, track: { type, codec } }]
  executeDelay = 0,
  encoders = { video: ['avc', 'vp9', 'vp8'], audio: ['opus'] },
} = {}) {
  const stats = { inputsCreated: 0, inputsDisposed: 0, executed: 0, canceled: 0, lastConversion: null, lastOptions: null }

  class Input {
    constructor({ source }) { this.blob = source.blob; stats.inputsCreated++; this.disposed = false }
    async desc() { return JSON.parse((await this.blob.text()).trimEnd()) }
    async getFormat() { return { name: (await this.desc()).container } }
    async getPrimaryVideoTrack() {
      const d = await this.desc()
      if (d.throws) throw Object.assign(new Error('boom'), { name: d.throws })
      return d.video && {
        codec: d.video.codec, displayWidth: d.video.width, displayHeight: d.video.height,
        canDecode: async () => d.video.decodable,
        computePacketStats: async () => ({ averagePacketRate: d.video.fps, averageBitrate: d.video.bitrate }),
      }
    }
    async getPrimaryAudioTrack() {
      const d = await this.desc()
      return d.audio && { codec: d.audio.codec, numberOfChannels: d.audio.channels, sampleRate: d.audio.sampleRate, canDecode: async () => d.audio.decodable }
    }
    async getAudioTracks() { const d = await this.desc(); return d.audio ? Array.from({ length: d.audioTracks ?? 1 }, () => ({})) : [] }
    async computeDuration() { return (await this.desc()).duration }
    dispose() { this.disposed = true; stats.inputsDisposed++ }
  }
  class BlobSource { constructor(blob) { this.blob = blob } }
  class BufferTarget { constructor() { this.buffer = null } }
  class Output { constructor({ format, target }) { this.format = format; this.target = target } }
  class Mp4OutputFormat { id = 'mp4'; getSupportedVideoCodecs() { return ['avc', 'hevc', 'vp9', 'av1'] } getSupportedAudioCodecs() { return ['aac', 'mp3', 'opus', 'flac'] } }
  class WebMOutputFormat { id = 'webm'; getSupportedVideoCodecs() { return ['vp9', 'vp8', 'av1'] } getSupportedAudioCodecs() { return ['opus', 'vorbis'] } }
  class Quality { constructor(options) { this.options = options } }

  class Conversion {
    static async init(options) {
      const c = new Conversion(options)
      const source = await options.input.desc()
      c.source = source
      c.discardedTracks = discard
      c.isValid = true
      stats.lastConversion = c
      stats.lastOptions = options
      return c
    }
    constructor(options) { this.options = options; this.state = 'idle'; this.canceled = false }
    async cancel() { this.canceled = true; stats.canceled++ }
    async execute() {
      stats.executed++
      const steps = 5
      for (let i = 1; i <= steps; i++) {
        if (executeDelay) await new Promise((r) => setTimeout(r, executeDelay))
        if (this.canceled) throw new FakeCanceled()
        this.onProgress?.(i / steps, i)
      }
      const { video, audio } = this.options
      const src = this.source
      let desc = {
        container: this.options.output.format.id === 'webm' ? 'WebM' : 'MP4',
        duration: src.duration,
        video: { codec: video.codec, width: video.width, height: video.height, fps: src.video.fps, bitrate: video.quality.options.bitrate, decodable: true },
        audio: audio.discard || !src.audio ? null : { codec: audio.codec ?? src.audio.codec, channels: 2, sampleRate: 48000, decodable: true },
      }
      if (tamper) desc = tamper(desc)
      const json = JSON.stringify(desc)
      const text = json + ' '.repeat(Math.max(0, outputBytes - json.length))
      this.options.output.target.buffer = new TextEncoder().encode(text).buffer
    }
  }

  const engine = {
    Input, BlobSource, BufferTarget, Output, Mp4OutputFormat, WebMOutputFormat, Quality, Conversion,
    MP4: {}, WEBM: {},
    ConversionCanceledError: FakeCanceled,
    UnsupportedInputFormatError: class UnsupportedInputFormatError extends Error {},
    canEncodeVideo: async () => encodable,
    getEncodableVideoCodecs: async (codecs) => codecs.filter((c) => encoders.video.includes(c)),
    getEncodableAudioCodecs: async (codecs) => codecs.filter((c) => encoders.audio.includes(c)),
  }
  return { engine, stats }
}
