// The Image Compressor's settings, built from what this browser can actually encode.

import { encodableFormats } from './capabilities.js'
import { PALETTE_SIZES, targetToBytes } from './compress.js'
import { OUTPUT_FORMATS } from './resize.js'

/**
 * Each preset is a real bundle of settings, applied to the fields when chosen:
 *   light     quality 90: the saving is modest and the loss is hard to see
 *   balanced  quality 80: a good default for photos on the web
 *   strong    quality 60 and PNG colours reduced to 256: the smallest files, with visible loss in places
 */
export const PRESETS = {
  light: { quality: 90, reduceColours: false, paletteSize: '256' },
  balanced: { quality: 80, reduceColours: false, paletteSize: '256' },
  strong: { quality: 60, reduceColours: true, paletteSize: '256' },
}

const PRESET_HELP = {
  light: 'Quality 90. A modest saving that is hard to see. PNG files are optimised without reducing colours.',
  balanced: 'Quality 80. A good balance for photos. PNG files are optimised without reducing colours.',
  strong: 'Quality 60 and PNG colours reduced to 256. The smallest files; loss may be visible, and gradients can band.',
  custom: 'Your own settings.',
}

/** Which preset the current values match, or 'custom'. */
export function matchPreset(values) {
  return (
    Object.keys(PRESETS).find((id) => {
      const p = PRESETS[id]
      return values.quality === p.quality && Boolean(values.reduceColours) === p.reduceColours && (!p.reduceColours || String(values.paletteSize) === p.paletteSize)
    }) ?? 'custom'
  )
}

const MIN_TARGET_BYTES = 1024
const MAX_TARGET_BYTES = 1024 ** 3

export function buildCompressFields(capabilities) {
  const formats = encodableFormats(capabilities).filter((format) => OUTPUT_FORMATS.includes(format.id))
  const isQuality = (values) => values.mode === 'quality'
  const hasLossy = (values) => values.format !== 'png'
  const hasPng = (values) => values.format === 'png' || values.format === 'original'

  return [
    {
      id: 'mode',
      type: 'radio',
      label: 'Compress by',
      options: [
        { value: 'quality', label: 'Quality' },
        { value: 'target', label: 'Target file size' },
      ],
      default: 'quality',
      help: (values) =>
        isQuality(values)
          ? 'Pick a preset or set the quality yourself. The saving depends on the image.'
          : 'The quality is searched for you. It aims at the size and does not promise to hit it. PNG has no quality setting, so a target applies to JPG and WebP only.',
    },
    {
      id: 'preset',
      type: 'select',
      label: 'Preset',
      options: [
        { value: 'light', label: 'Light compression' },
        { value: 'balanced', label: 'Balanced compression' },
        { value: 'strong', label: 'Strong compression' },
        { value: 'custom', label: 'Custom' },
      ],
      default: 'balanced',
      showWhen: isQuality,
      help: (values) => PRESET_HELP[values.preset],
    },
    {
      id: 'quality',
      type: 'range',
      label: 'Quality',
      min: 1,
      max: 100,
      step: 1,
      default: 80,
      format: (value) => `${value}%`,
      showWhen: (values) => isQuality(values) && hasLossy(values),
      help: (values) =>
        `Applies to JPG and WebP, and each format has its own scale: the same number gives a different look and file size in JPG and WebP.${values.format === 'original' ? ' PNG files have no quality setting.' : ''}`,
    },
    {
      id: 'targetSize',
      type: 'number',
      label: 'Target size',
      step: 'any',
      default: 500,
      required: true,
      showWhen: (values) => values.mode === 'target',
      validate: (value, values) => {
        if (value === null) return ''
        const bytes = targetToBytes(value, values.targetUnit)
        if (bytes < MIN_TARGET_BYTES) return 'Enter at least 1 KB.'
        if (bytes > MAX_TARGET_BYTES) return 'Enter 1 GB or less.'
        return ''
      },
    },
    {
      id: 'targetUnit',
      type: 'select',
      label: 'Unit',
      options: [
        { value: 'KB', label: 'KB (kilobytes)' },
        { value: 'MB', label: 'MB (megabytes)' },
      ],
      default: 'KB',
      showWhen: (values) => values.mode === 'target',
      help: 'Files already under the target are left as they are.',
    },
    {
      id: 'format',
      type: 'select',
      label: 'Save as',
      options: [{ value: 'original', label: 'Same as the original' }, ...formats.map((f) => ({ value: f.id, label: f.label }))],
      default: 'original',
      help: (values) =>
        ({
          original: 'PNG, JPG and WebP files keep their type. GIF and AVIF files are saved as PNG.',
          png: 'PNG is lossless and has no quality setting. It is re-saved with better compression; the saving is often small for photos and larger for screenshots and graphics.',
          jpeg: 'JPG cannot store transparency. Transparent areas are filled with the colour below.',
          webp: 'WebP keeps transparency and is often smaller than JPG at a similar look.',
        })[values.format],
    },
    {
      id: 'background',
      type: 'radio',
      label: 'Fill transparent areas with',
      options: [
        { value: 'white', label: 'White' },
        { value: 'black', label: 'Black' },
      ],
      default: 'white',
      showWhen: (values) => values.format === 'jpeg' || values.format === 'original',
      help: 'Only used when an image is saved as JPG, which cannot store transparency.',
    },
    {
      id: 'reduceColours',
      type: 'checkbox',
      label: 'Reduce PNG colours (lossy)',
      default: false,
      showWhen: (values) => isQuality(values) && hasPng(values),
      help: 'Rewrites PNG files that have many colours with a smaller palette. This is lossy: gradients and photos can band. Images with soft transparency are skipped. Off, PNG files keep every colour.',
    },
    {
      id: 'paletteSize',
      type: 'select',
      label: 'Colours to keep',
      options: PALETTE_SIZES.map((n) => ({ value: String(n), label: `${n} colours` })),
      default: '256',
      showWhen: (values) => isQuality(values) && hasPng(values) && values.reduceColours,
    },
  ]
}
