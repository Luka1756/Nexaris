// Image Converter: PNG, JPG, WebP, AVIF and GIF, converted in the browser.
// Which output formats are offered depends on what this browser can really encode.

import { createFileWorkflow } from '../../components/tool/file-workflow.js'
import { detectCapabilities } from '../../lib/image/capabilities.js'
import { createBrowserEnv } from '../../lib/image/browser.js'
import { convertImages } from '../../lib/image/convert.js'
import { INPUT_EXTENSIONS, INPUT_LABEL, INPUT_MIME_TYPES } from '../../lib/image/formats.js'
import { inspectImage } from '../../lib/image/inspect.js'
import { buildSettingFields } from '../../lib/image/settings.js'

export default async function mount(ctx) {
  const env = createBrowserEnv()
  const capabilities = await detectCapabilities(env)

  return createFileWorkflow({
    accept: { extensions: INPUT_EXTENSIONS, mimeTypes: INPUT_MIME_TYPES, label: INPUT_LABEL },
    settings: buildSettingFields(capabilities),
    runLabel: 'Convert',
    compare: true,
    zipName: 'nexaris-converted-images.zip',
    inspect: (file) => inspectImage(file, capabilities),
    process: (files, settings, { signal, onProgress }) =>
      convertImages(files, { ...settings, capabilities, signal, onProgress }, env),
  })(ctx)
}
