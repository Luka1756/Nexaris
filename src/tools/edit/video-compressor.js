// Video Compressor: smaller MP4 and WebM videos, compressed in the browser with WebCodecs.
// The work is in src/lib/video/. Mediabunny is imported lazily (engine.js), so it is only downloaded
// when this page opens.

import { createFileWorkflow } from '../../components/tool/file-workflow.js'
import { ToolError } from '../../utils/errors.js'
import { detectVideoCapabilities } from '../../lib/video/capabilities.js'
import { compressVideos } from '../../lib/video/compress.js'
import { loadEngine } from '../../lib/video/engine.js'
import { INPUT_EXTENSIONS, INPUT_LABEL, INPUT_MIME_TYPES, MAX_INPUT_BYTES } from '../../lib/video/formats.js'
import { describeInfo, inspectVideoFile } from '../../lib/video/probe.js'
import { planConversion } from '../../lib/video/plan.js'
import { resolutionOptions } from '../../lib/video/presets.js'
import { buildVideoFields } from '../../lib/video/settings.js'
import { h } from '../../utils/dom.js'

export default async function mount(ctx) {
  let engine
  try {
    engine = await loadEngine()
  } catch {
    return h('div', { class: 'callout callout-error', role: 'alert' }, 'The video engine could not be loaded. Check your connection and reload the page.')
  }
  const capabilities = await detectVideoCapabilities(engine)
  if (!capabilities.supported) return h('div', { class: 'callout callout-error', role: 'alert' }, capabilities.reason)

  const infos = new Map() // File -> what was found in it ({ info } or { error }), for the size choices and the plan
  let current = null // the file that is currently added
  let workflow = null // the shared workflow's api, set once the first file list change reports it

  const showSizes = (file) => {
    const video = infos.get(file)?.info?.video
    workflow?.setOptions('resolution', resolutionOptions(video?.width ?? 0, video?.height ?? 0))
  }

  return createFileWorkflow({
    accept: { extensions: INPUT_EXTENSIONS, mimeTypes: INPUT_MIME_TYPES, label: INPUT_LABEL },
    multiple: false,
    maxFileSize: MAX_INPUT_BYTES,
    hint: 'One video at a time. It is processed on this device and never uploaded.',
    settings: buildVideoFields(capabilities, (values) => {
      const found = current && infos.get(current)
      return found?.info ? planConversion({ info: found.info, settings: values, capabilities }).warnings : []
    }),
    runLabel: 'Compress',
    showOriginals: true,
    zipName: 'nexaris-compressed-video.zip',
    // Shown under the file once it is added: what was found in it. A file that cannot be read is
    // reported here and blocks Compress (see validateRun), rather than failing later.
    async inspect(file) {
      try {
        const info = await inspectVideoFile(file, engine)
        infos.set(file, { info })
        showSizes(file)
        const container = /webm/i.test(info.container ?? '') ? 'webm' : /mp4/i.test(info.container ?? '') ? 'mp4' : null
        if (container && capabilities.containers[container]?.available) workflow?.setValues({ format: container })
        return [`Found: ${describeInfo(info)}`]
      } catch (error) {
        const message = error instanceof ToolError ? error.message : 'This video could not be read.'
        infos.set(file, { error: message })
        return [message]
      }
    },
    onFilesChange(files, api) {
      workflow = api
      current = files[0] ?? null
      showSizes(files[0])
    },
    // Re-checks the plan whenever the settings change, so a problem is explained before Compress is pressed.
    validateRun(files, settings) {
      const found = infos.get(files[0])
      if (!found) return ''
      if (found.error) return found.error
      const planned = planConversion({ info: found.info, settings, capabilities })
      return planned.ok ? '' : planned.errors.join(' ')
    },
    summarize: (outputs) => {
      const stats = outputs[0]?.stats
      if (!stats) return 'Done'
      return stats.kept === 'compressed'
        ? `Compressed · saved ${stats.percentSaved}%`
        : 'Not smaller · original kept'
    },
    process: (files, settings, { signal, onProgress }) => compressVideos(files, settings, { engine, capabilities, signal, onProgress }),
  })(ctx)
}
