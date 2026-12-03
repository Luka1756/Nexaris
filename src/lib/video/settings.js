// The Video Compressor's settings, built from what this browser can actually encode.

import { availableContainers, describeContainer } from './capabilities.js'
import { CONTAINERS } from './formats.js'
import { MAX_BITRATE_KBPS, MIN_BITRATE_KBPS, PRESETS, resolutionOptions } from './presets.js'

const PRESET_HELP = {
  light: 'About 0.10 bits per pixel per frame (around 2.8 Mbps for 720p at 30 fps). A modest saving that is hard to see.',
  balanced: 'About 0.065 bits per pixel per frame (around 1.8 Mbps for 720p at 30 fps). A sensible default for most videos.',
  strong: 'About 0.04 bits per pixel per frame (around 1.1 Mbps for 720p at 30 fps). The smallest files; fine detail and fast motion may look soft.',
  custom: 'Set the video bitrate yourself, in kilobits per second.',
}

/** `notesFor(values)` returns the plan's warnings for the file that is currently added, so limits are shown before processing. */
export function buildVideoFields(capabilities, notesFor = () => []) {
  const containers = availableContainers(capabilities)
  return [
    {
      id: 'format',
      type: 'select',
      label: 'Save as',
      options: containers.map((id) => ({ value: id, label: CONTAINERS[id].name })),
      default: containers[0],
      help: (values) => describeContainer(capabilities, values.format),
    },
    {
      id: 'preset',
      type: 'select',
      label: 'Preset',
      options: [...Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.label })), { value: 'custom', label: 'Custom' }],
      default: 'balanced',
      help: (values) => `${PRESET_HELP[values.preset]} These set a bitrate target, not a quality level or a file size. The result depends on the video, so it is always measured against the original.`,
    },
    {
      id: 'customBitrate',
      type: 'number',
      label: 'Video bitrate',
      min: MIN_BITRATE_KBPS,
      max: MAX_BITRATE_KBPS,
      integer: true,
      step: 1,
      default: 1500,
      required: true,
      unit: 'kbps',
      showWhen: (values) => values.preset === 'custom',
      help: `Between ${MIN_BITRATE_KBPS} and ${MAX_BITRATE_KBPS} kbps. The encoder aims at this and may land lower on simple footage.`,
    },
    {
      id: 'resolution',
      type: 'select',
      label: 'Size',
      options: resolutionOptions(0, 0),
      default: 'original',
      help: 'Only sizes smaller than the video are offered, and the shape of the picture is kept. Add a video to see them.',
    },
    {
      id: 'audio',
      type: 'select',
      label: 'Audio',
      options: [
        { value: 'keep', label: 'Keep audio' },
        { value: 'remove', label: 'Remove audio (video only)' },
      ],
      default: 'keep',
      help: (values) => {
        const notes = notesFor(values).filter((n) => /audio/i.test(n))
        if (notes.length > 0) return notes.join(' ')
        return values.audio === 'remove'
          ? 'The result will have no sound.'
          : 'Audio is copied unchanged when the format can hold it. If it cannot, you are told before anything is processed.'
      },
    },
  ]
}
