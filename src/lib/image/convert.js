// The conversion pipeline: decode -> draw -> (check transparency) -> encode -> verify.
//
// Everything browser-specific comes in through `env`, so the logic is unit tested in Node:
//   env.decode(file)                  Promise<{ width, height, close() }>   throws if the file cannot be decoded
//   env.createSurface(width, height)  { drawImage(bitmap), fillBehind(css), readRows(y, rows) -> RGBA bytes,
//                                       toBlob(mime, quality) -> Promise<Blob|null>, release() }
//   env.yieldToUI()                   optional; lets the page repaint and handle clicks between files
//
// Memory: files are converted one at a time; the decoded bitmap and the canvas are released as soon as
// they are no longer needed, including when a conversion fails or is cancelled. Pixels are only ever read
// from the canvas in bands (transparency check and GIF encoding), never as one whole-image copy.
// canvas.toBlob (PNG, JPG, WebP, AVIF) is done by the browser, which manages its own memory for it.

import { ToolError, isAbortError, throwIfAborted } from '../../utils/errors.js'
import { sniffBytes } from '../../utils/files.js'
import { outputName, uniqueNames } from '../../utils/filenames.js'
import { processEach } from '../../utils/process.js'
import { detectAnimation } from './animation.js'
import { getFormat } from './formats.js'
import { encodeGifBanded } from './gif.js'
import { scanTransparency } from './transparency.js'

export const BACKGROUNDS = {
  white: { css: '#ffffff', name: 'white' },
  black: { css: '#000000', name: 'black' },
}

const TYPE_LABELS = { png: 'PNG', jpeg: 'JPG', webp: 'WebP', avif: 'AVIF', gif: 'GIF' }
const ANIMATED_LABELS = { gif: 'GIF', webp: 'WebP', png: 'PNG (APNG)' }

/** "photo.png" -> "photo.jpg". If that would be the same name as the original, "photo-converted.png". */
export function outputFilename(originalName, formatId) {
  const format = getFormat(formatId)
  const name = outputName(originalName, { extension: format.extension })
  return name.toLowerCase() === String(originalName).split(/[\\/]/).pop().toLowerCase()
    ? outputName(originalName, { extension: format.extension, suffix: '-converted' })
    : name
}

export function animationNote(type) {
  return `This is an animated ${ANIMATED_LABELS[type] ?? 'image'}. Only its first frame is converted, so the result is a still image.`
}

function decodeFailure(file, type, capabilities) {
  if (type && capabilities && capabilities.decode[type] === false) {
    return `This browser can't open ${TYPE_LABELS[type]} images, so “${file.name}” can't be converted here. Try a current version of Chrome, Edge, Firefox or Safari.`
  }
  return `“${file.name}” couldn't be read as an image. It may be damaged, or not really the type its name says.`
}

async function verifyEncoding(blob, format) {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer())
  if (sniffBytes(head) !== format.id) {
    throw new ToolError(`This browser can't create ${format.label} files, so nothing was converted. Choose another format.`)
  }
}

/**
 * Converts one image. options: { format, quality (1-100), background ('white'|'black'), capabilities, signal, onProgress }.
 * Returns { blob, width, height, notes } where notes are plain-language remarks about what changed.
 * Throws ToolError with a message the user can read.
 */
export async function convertImage(file, options, env) {
  const { format: formatId, quality = 85, background = 'white', capabilities, signal, onProgress } = options
  const format = getFormat(formatId)
  if (!format) throw new ToolError('Choose an output format.')
  if (capabilities && !capabilities.encode[format.id]) {
    throw new ToolError(`This browser can't create ${format.label} files. Choose another format.`)
  }

  throwIfAborted(signal)
  onProgress?.(0)
  const { type, animated } = await detectAnimation(file)
  throwIfAborted(signal)

  let bitmap = null
  let surface = null
  try {
    try {
      bitmap = await env.decode(file)
    } catch {
      throw new ToolError(decodeFailure(file, type, capabilities))
    }
    throwIfAborted(signal)
    const { width, height } = bitmap
    if (!width || !height) throw new ToolError(decodeFailure(file, type, capabilities))
    onProgress?.(0.25)

    const tooLarge = new ToolError(`This image (${width} × ${height} px) is too large for your browser to convert.`)
    try {
      surface = env.createSurface(width, height)
      surface.drawImage(bitmap)
    } catch {
      throw tooLarge
    }
    bitmap.close()
    bitmap = null
    throwIfAborted(signal)
    onProgress?.(0.45)

    const notes = []
    if (animated) notes.push(animationNote(type))
    if (type === format.id) {
      notes.push(`This file was already ${format.label}; it was converted again${format.lossy ? ` at quality ${quality}` : ''}.`)
    }

    // Transparency matters only where the target cannot store it fully.
    let transparency = { transparent: false, partial: false }
    if (format.transparency !== 'full') {
      transparency = scanTransparency((y, rows) => surface.readRows(y, rows), width, height, {
        needPartial: format.transparency === 'binary',
      })
    }
    if (format.id === 'jpeg' && transparency.transparent) {
      const fill = BACKGROUNDS[background] ?? BACKGROUNDS.white
      surface.fillBehind(fill.css)
      notes.push(`JPG can't store transparency, so transparent areas were filled with ${fill.name}.`)
    }
    throwIfAborted(signal)
    onProgress?.(0.6)
    // Let the page repaint (and see a Cancel click) before the heavy encoding step.
    await env.yieldToUI?.()
    throwIfAborted(signal)

    let blob
    if (format.id === 'gif') {
      // Read and encode in bands: the whole image is never copied into one pixel buffer.
      let gif
      try {
        gif = await encodeGifBanded({
          width,
          height,
          readRows: (y, rows) => surface.readRows(y, rows),
          signal,
          pause: env.yieldToUI,
          onProgress: (fraction) => onProgress?.(0.6 + fraction * 0.4),
        })
      } catch (error) {
        if (error instanceof ToolError || isAbortError(error)) throw error
        throw tooLarge
      }
      blob = new Blob([gif.bytes], { type: format.mime })
      if (gif.partialAlpha) notes.push('GIF supports only fully transparent or fully solid pixels, so soft edges were hardened.')
      if (gif.reducedColours) notes.push('GIF is limited to 256 colours, so colours were reduced. Photos and gradients can show banding.')
    } else {
      blob = await surface.toBlob(format.mime, format.lossy ? Math.min(100, Math.max(1, quality)) / 100 : undefined)
      if (!blob) throw tooLarge
    }
    throwIfAborted(signal)
    await verifyEncoding(blob, format)
    onProgress?.(1)
    return { blob, width, height, notes }
  } finally {
    bitmap?.close()
    surface?.release()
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
