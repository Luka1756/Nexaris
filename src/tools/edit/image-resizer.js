// Image Resizer: resize images by percentage, to an exact size, or to fit within limits.
// Resizing is done by the shared image pipeline (src/lib/image/resize.js); this file wires it to the page,
// including keeping width and height in step while the aspect ratio is locked.

import { createFileWorkflow } from '../../components/tool/file-workflow.js'
import { detectCapabilities } from '../../lib/image/capabilities.js'
import { createBrowserEnv } from '../../lib/image/browser.js'
import { INPUT_EXTENSIONS, INPUT_LABEL, INPUT_MIME_TYPES } from '../../lib/image/formats.js'
import { inspectImage } from '../../lib/image/inspect.js'
import { MAX_SIDE, linkSizes, measureImage, resizeImages } from '../../lib/image/resize.js'
import { buildResizeFields } from '../../lib/image/resize-settings.js'

export default async function mount(ctx) {
  const env = createBrowserEnv()
  const capabilities = await detectCapabilities(env)

  // The locked aspect ratio follows the first image in the list. `driver` is the side the user typed last.
  let driver = 'width'
  let reference = null // the File the ratio was measured from
  let ratio = null

  const clamp = (value) => Math.min(MAX_SIDE, value)

  return createFileWorkflow({
    accept: { extensions: INPUT_EXTENSIONS, mimeTypes: INPUT_MIME_TYPES, label: INPUT_LABEL },
    settings: buildResizeFields(capabilities),
    runLabel: 'Resize',
    compare: true,
    showOriginals: true,
    zipName: 'nexaris-resized-images.zip',
    inspect: (file) => inspectImage(file, capabilities),
    onSettingsChange(values, changedId, api) {
      if (changedId === 'width' || changedId === 'height') driver = changedId
      if (!['width', 'height', 'lock', 'mode'].includes(changedId)) return
      const { driver: _ignored, ...patch } = linkSizes({ ...values, driver }, ratio, changedId === 'width' || changedId === 'height' ? changedId : 'lock')
      if (patch.height !== undefined) patch.height = clamp(patch.height)
      if (patch.width !== undefined) patch.width = clamp(patch.width)
      if (Object.keys(patch).length > 0) api.setValues(patch)
    },
    async onFilesChange(files, api) {
      const first = files[0] ?? null
      if (first === reference) return
      const firstEver = reference === null
      reference = first
      ratio = null
      if (!first) return
      const size = await measureImage(first, env)
      if (reference !== first || !size) return // the list changed meanwhile, or the file cannot be read
      ratio = size.width / size.height
      const values = api.getValues()
      if (firstEver) {
        // Start from the size of the first image, which is what people usually want to change.
        api.setValues({ width: Math.min(size.width, MAX_SIDE), height: Math.min(size.height, MAX_SIDE) })
        driver = 'width'
      } else if (values.lock) {
        api.setValues(linkSizes({ ...values, driver }, ratio, 'lock'))
      }
    },
    process: (files, settings, { signal, onProgress }) =>
      resizeImages(files, { ...settings, driver, capabilities, signal, onProgress }, env),
  })(ctx)
}
