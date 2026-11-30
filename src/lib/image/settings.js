// The converter's settings, built from what this browser can actually do.

import { encodableFormats, unavailableFormats } from './capabilities.js'
import { getFormat, isLossy } from './formats.js'

export const DEFAULT_QUALITY = 85

const joinLabels = (formats) => formats.map((format) => format.label).join(', ')

/** Settings fields for createFileWorkflow. Only formats this browser can encode are offered. */
export function buildSettingFields(capabilities) {
  const formats = encodableFormats(capabilities)
  const missing = unavailableFormats(capabilities)
  const preferred = formats.find((format) => format.id === 'jpeg') ?? formats[0]

  return [
    {
      id: 'format',
      type: 'select',
      label: 'Convert to',
      options: formats.map((format) => ({ value: format.id, label: format.label })),
      default: preferred.id,
      help: (values) =>
        [
          getFormat(values.format)?.hint,
          missing.length > 0 ? `${joinLabels(missing)} output is not available in this browser.` : '',
        ]
          .filter(Boolean)
          .join(' '),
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
      showWhen: (values) => isLossy(values.format),
      help: 'Lower quality makes a smaller file but loses more detail.',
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
      showWhen: (values) => values.format === 'jpeg',
      help: 'JPG cannot store transparency, so any transparent part of an image is filled with this colour.',
    },
  ]
}
