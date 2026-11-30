// The Image Resizer's settings, built from what this browser can actually encode.

import { encodableFormats } from './capabilities.js'
import { getFormat } from './formats.js'
import { DEFAULT_QUALITY } from './settings.js'
import { MAX_PERCENT, MAX_SIDE, MIN_PERCENT, MIN_SIDE, OUTPUT_FORMATS } from './resize.js'

export const UPSCALE_WARNING =
  'Enlarging cannot add detail that was never in the picture. Enlarged images can look soft or blocky.'

const sideField = (id, label, extra = {}) => ({
  id,
  type: 'number',
  label,
  min: MIN_SIDE,
  max: MAX_SIDE,
  step: 1,
  integer: true,
  unit: 'px',
  ...extra,
})

export function buildResizeFields(capabilities) {
  const formats = encodableFormats(capabilities).filter((format) => OUTPUT_FORMATS.includes(format.id))
  const lossyOutput = (values) => values.format !== 'png'

  return [
    {
      id: 'mode',
      type: 'radio',
      label: 'Resize by',
      options: [
        { value: 'percent', label: 'Percentage' },
        { value: 'exact', label: 'Exact size' },
        { value: 'fit', label: 'Fit within' },
      ],
      default: 'percent',
      help: (values) =>
        ({
          percent: 'Each image is scaled to this percentage of its own size.',
          exact: 'Every image gets this width and height.',
          fit: 'Each image is made as large as it can be without going over either limit. The shape is kept.',
        })[values.mode],
    },
    {
      id: 'percent',
      type: 'range',
      label: 'Scale',
      min: MIN_PERCENT,
      max: MAX_PERCENT,
      step: 1,
      default: 50,
      format: (value) => `${value}%`,
      showWhen: (values) => values.mode === 'percent',
      validate: (value, values) => (value > 100 && !values.allowUpscale ? 'Turn on “Allow enlarging” to go above 100%.' : ''),
    },
    sideField('width', 'Width', {
      default: 1280,
      required: true,
      showWhen: (values) => values.mode === 'exact',
    }),
    sideField('height', 'Height', {
      default: 720,
      required: true,
      showWhen: (values) => values.mode === 'exact',
    }),
    {
      id: 'lock',
      type: 'checkbox',
      label: 'Lock aspect ratio',
      default: true,
      showWhen: (values) => values.mode === 'exact',
      help: (values) =>
        values.lock
          ? 'Changing one side changes the other. Images with other shapes get the same width (or height) and keep their own shape.'
          : 'Every image is made exactly this size, and is stretched or squashed if its shape is different.',
    },
    sideField('maxWidth', 'Maximum width', {
      default: 1920,
      showWhen: (values) => values.mode === 'fit',
      validate: (value, values) => (value === null && values.maxHeight === null ? 'Enter a maximum width or height.' : ''),
    }),
    sideField('maxHeight', 'Maximum height', {
      default: 1080,
      showWhen: (values) => values.mode === 'fit',
    }),
    {
      id: 'allowUpscale',
      type: 'checkbox',
      label: 'Allow enlarging',
      default: false,
      help: (values) =>
        values.allowUpscale
          ? UPSCALE_WARNING
          : 'Off: images are never made bigger than they are. An image smaller than the size you ask for is reported, not enlarged.',
    },
    {
      id: 'format',
      type: 'select',
      label: 'Save as',
      options: [{ value: 'original', label: 'Same as the original' }, ...formats.map((f) => ({ value: f.id, label: f.label }))],
      default: 'original',
      help: (values) =>
        values.format === 'original'
          ? 'PNG, JPG and WebP files keep their type. Other types (GIF, AVIF) are saved as PNG.'
          : getFormat(values.format)?.hint,
    },
    {
      id: 'quality',
      type: 'range',
      label: 'Quality',
      min: 1,
      max: 100,
      step: 1,
      default: DEFAULT_QUALITY,
      format: (value) => `${value}%`,
      showWhen: lossyOutput,
      help: 'Applies to JPG and WebP. Lower quality makes a smaller file but loses more detail.',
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
  ]
}
