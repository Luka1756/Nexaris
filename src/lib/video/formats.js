// What the Video Compressor accepts and produces. Kept apart from the image code on purpose.

export const INPUT_EXTENSIONS = ['mp4', 'm4v', 'webm']
export const INPUT_MIME_TYPES = ['video/mp4', 'video/x-m4v', 'video/webm']
export const INPUT_LABEL = 'MP4 or WebM videos'

/** Larger files are refused: the result is held in memory until it is downloaded. */
export const MAX_INPUT_BYTES = 1024 ** 3

export const CONTAINERS = {
  mp4: { id: 'mp4', name: 'MP4', mime: 'video/mp4', extension: 'mp4' },
  webm: { id: 'webm', name: 'WebM', mime: 'video/webm', extension: 'webm' },
}

// Friendly names for the codecs Mediabunny reports.
const CODEC_NAMES = {
  avc: 'H.264', hevc: 'H.265 (HEVC)', vp8: 'VP8', vp9: 'VP9', av1: 'AV1',
  aac: 'AAC', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC', ac3: 'AC-3', eac3: 'E-AC-3',
}

export const codecName = (codec) => CODEC_NAMES[codec] ?? (codec ? String(codec).toUpperCase() : 'unknown')
