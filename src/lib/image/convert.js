// Converting one image, and batches of them: decode -> encode (src/lib/image/pipeline.js has the stages).
//
// The pipeline is the shared part, so other tools can run their own step between decoding and encoding.
// This module adds what only a converter needs: the "already this format" remark, the output file names
// and the batch loop. Everything browser-specific comes in through `env`; see pipeline.js.
//
// Memory: files are converted one at a time; the decoded bitmap and the canvas are released as soon as
// they are no longer needed, including when a conversion fails or is cancelled.

import { outputName, uniqueNames } from '../../utils/filenames.js'
import { processEach } from '../../utils/process.js'
import { getFormat } from './formats.js'
import { BACKGROUNDS, animationNote, decodeToSurface, encodeSurface, resolveOutputFormat } from './pipeline.js'

// Kept here so existing imports of these names from convert.js keep working.
export { BACKGROUNDS, animationNote }

/** "photo.png" -> "photo.jpg". If that would be the same name as the original, "photo-converted.png". */
export function outputFilename(originalName, formatId) {
  const format = getFormat(formatId)
  const name = outputName(originalName, { extension: format.extension })
  return name.toLowerCase() === String(originalName).split(/[\\/]/).pop().toLowerCase()
    ? outputName(originalName, { extension: format.extension, suffix: '-converted' })
    : name
}

/**
 * Converts one image. options: { format, quality (1-100), background ('white'|'black'), capabilities, signal, onProgress }.
 * Returns { blob, width, height, notes } where notes are plain-language remarks about what changed.
 * Throws ToolError with a message the user can read.
 */
export async function convertImage(file, options, env) {
  const { format: formatId, quality = 85, background = 'white', capabilities, signal, onProgress } = options
  const format = resolveOutputFormat(formatId, capabilities)

  // Decoding is the first 45% of the work, encoding the rest.
  const stage = (from, to) => (onProgress ? (fraction) => onProgress(from + (to - from) * fraction) : undefined)

  let decoded = null
  try {
    decoded = await decodeToSurface(file, env, { capabilities, signal, onProgress: stage(0, 0.45) })
    const notes = [...decoded.notes]
    if (decoded.type === format.id) {
      notes.push(`This file was already ${format.label}; it was converted again${format.lossy ? ` at quality ${quality}` : ''}.`)
    }
    const encoded = await encodeSurface(decoded.surface, { format: format.id, quality, background, capabilities, signal, onProgress: stage(0.45, 1) }, env)
    return { blob: encoded.blob, width: decoded.width, height: decoded.height, notes: [...notes, ...encoded.notes] }
  } finally {
    decoded?.release()
  }
}

/**
 * Converts a batch, one file at a time. A file that fails is reported and the rest continue;
 * cancellation stops everything. Output names are made unique within the batch.
 */
export async function convertImages(files, options, env) {
  const { signal, onProgress, ...conversion } = options
  const result = await processEach(
    files,
    async (file, { onProgress: reportFile }) => {
      const converted = await convertImage(file, { ...conversion, signal, onProgress: reportFile }, env)
      await env.yieldToUI?.()
      return {
        name: outputFilename(file.name, conversion.format),
        blob: converted.blob,
        notes: converted.notes,
        width: converted.width,
        height: converted.height,
      }
    },
    { signal, onProgress },
  )
  const names = uniqueNames(result.outputs.map((output) => output.name))
  result.outputs.forEach((output, index) => {
    output.name = names[index]
  })
  return result
}
