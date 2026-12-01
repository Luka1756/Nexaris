// Image Compressor: smaller JPG, WebP and PNG files, by quality or to a target size.
// The work is in src/lib/image/compress.js (and png.js); this file wires it to the page and keeps the
// preset in step with the quality and colour settings.

import { createFileWorkflow } from '../../components/tool/file-workflow.js'
import { detectCapabilities } from '../../lib/image/capabilities.js'
import { createBrowserEnv } from '../../lib/image/browser.js'
import { compressImages, summariseBatch, targetToBytes } from '../../lib/image/compress.js'
import { buildCompressFields, PRESETS, matchPreset } from '../../lib/image/compress-settings.js'
import { INPUT_EXTENSIONS, INPUT_LABEL, INPUT_MIME_TYPES } from '../../lib/image/formats.js'
import { inspectImage } from '../../lib/image/inspect.js'

export default async function mount(ctx) {
  const env = createBrowserEnv()
  const capabilities = await detectCapabilities(env)

  return createFileWorkflow({
    accept: { extensions: INPUT_EXTENSIONS, mimeTypes: INPUT_MIME_TYPES, label: INPUT_LABEL },
    settings: buildCompressFields(capabilities),
    runLabel: 'Compress',
    compare: true,
    showOriginals: true,
    zipName: 'nexaris-compressed-images.zip',
    inspect: (file) => inspectImage(file, capabilities),
    summarize: (outputs) => summariseBatch(outputs),
    onSettingsChange(values, changedId, api) {
      if (changedId === 'preset' && PRESETS[values.preset]) api.setValues(PRESETS[values.preset])
      else if (['quality', 'reduceColours', 'paletteSize'].includes(changedId)) api.setValues({ preset: matchPreset(values) })
    },
    process: (files, settings, { signal, onProgress }) =>
      compressImages(
        files,
        {
          mode: settings.mode,
          quality: settings.quality,
          targetBytes: settings.mode === 'target' ? targetToBytes(settings.targetSize, settings.targetUnit) : null,
          targetUnit: settings.targetUnit,
          format: settings.format,
          background: settings.background,
          reduceColours: settings.mode === 'quality' && settings.reduceColours,
          paletteSize: Number(settings.paletteSize),
          capabilities,
          signal,
          onProgress,
        },
        env,
      ),
  })(ctx)
}
