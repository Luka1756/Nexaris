// Resizing images: working out the new size (pure, unit tested) and doing it through the shared pipeline.
//
// Three modes, all applied to every image in a batch:
//   percent   a percentage of each image's own size
//   exact     a width and height in pixels. With the aspect ratio locked, one side is given and the other follows
//             each image's own shape (so images of different shapes get the same width, or the same height).
//             Unlocked, every image becomes exactly width x height, stretched if its shape differs.
//   fit       a maximum width and/or height; each image is scaled to fit inside, keeping its shape.
//
// Enlarging is off unless the user allows it. With it off, nothing is ever made bigger than the original:
// "fit" leaves smaller images at their size, and a size that would enlarge an image is refused for that image.
// Even when allowed, an enlarged image gets a note, because resizing cannot restore detail that was never there.

import { outputName, uniqueNames } from '../../utils/filenames.js'
import { ToolError } from '../../utils/errors.js'
import { processEach } from '../../utils/process.js'
import { getFormat } from './formats.js'
import { decodeToSurface, encodeSurface, resolveOutputFormat } from './pipeline.js'

export const MIN_SIDE = 1
/** The longest side we produce. Browsers support less than this for very large canvases; larger sizes are refused up front. */
export const MAX_SIDE = 16384

export const MIN_PERCENT = 1
export const MAX_PERCENT = 200

/** Formats the resizer writes. The converter does more; resizing only needs the common web formats. */
export const OUTPUT_FORMATS = ['png', 'jpeg', 'webp']

const px = (value) => value.toLocaleString('en-US')
const size = (width, height) => `${px(width)} × ${px(height)} px`
const clampSide = (value) => Math.max(MIN_SIDE, Math.round(value))

export const ENLARGE_NOTE = 'Enlarged. Resizing cannot add detail that is not in the original, so this can look soft or blocky.'

/**
 * Works out the output size for an image of `source` size ({ width, height }).
 *
 * settings: { mode: 'percent'|'exact'|'fit', percent, width, height, driver: 'width'|'height' (which side the locked
 *             aspect ratio follows), lock (boolean), maxWidth, maxHeight (either may be null), allowUpscale (boolean) }
 *
 * Returns { width, height, unchanged, enlarged, notes }. Throws a ToolError, in words the user can read, when the
 * result would be invalid (zero sized, too big, or an enlargement that was not allowed).
 */
export function planResize(source, settings) {
  const { width: sw, height: sh } = source
  if (!(sw >= 1 && sh >= 1)) throw new ToolError('This image has no size, so it cannot be resized.')
  const { mode, allowUpscale = false } = settings
  const notes = []
  let width
  let height

  if (mode === 'percent') {
    const percent = Number(settings.percent)
    if (!Number.isFinite(percent) || percent < MIN_PERCENT || percent > MAX_PERCENT) {
      throw new ToolError(`Choose a percentage between ${MIN_PERCENT}% and ${MAX_PERCENT}%.`)
    }
    if (percent > 100 && !allowUpscale) {
      throw new ToolError('Enlarging is turned off. Turn on “Allow enlarging” to go above 100%.')
    }
    width = clampSide((sw * percent) / 100)
    height = clampSide((sh * percent) / 100)
  } else if (mode === 'exact') {
    const targetWidth = Number(settings.width)
    const targetHeight = Number(settings.height)
    if (!Number.isInteger(targetWidth) || !Number.isInteger(targetHeight) || targetWidth < MIN_SIDE || targetHeight < MIN_SIDE) {
      throw new ToolError('Enter a width and a height of at least 1 pixel, as whole numbers.')
    }
    if (settings.lock) {
      if (settings.driver === 'height') {
        height = targetHeight
        width = clampSide((sw * targetHeight) / sh)
      } else {
        width = targetWidth
        height = clampSide((sh * targetWidth) / sw)
      }
    } else {
      width = targetWidth
      height = targetHeight
      if (Math.abs(width / height / (sw / sh) - 1) > 0.01) {
        notes.push('The proportions changed, so the image is stretched or squashed.')
      }
    }
  } else if (mode === 'fit') {
    const maxWidth = settings.maxWidth ?? null
    const maxHeight = settings.maxHeight ?? null
    if (maxWidth === null && maxHeight === null) throw new ToolError('Enter a maximum width or height.')
    for (const limit of [maxWidth, maxHeight]) {
      if (limit !== null && (!Number.isInteger(limit) || limit < MIN_SIDE)) {
        throw new ToolError('Enter a maximum width and height of at least 1 pixel, as whole numbers.')
      }
    }
    const scale = Math.min(maxWidth === null ? Infinity : maxWidth / sw, maxHeight === null ? Infinity : maxHeight / sh)
    if (scale >= 1 && !allowUpscale) {
      width = sw
      height = sh
      if (scale > 1) notes.push('Already within the size limit, so it was not enlarged.')
    } else {
      // Rounding can land one pixel over a limit; never let it.
      width = Math.min(maxWidth ?? Infinity, clampSide(sw * scale))
      height = Math.min(maxHeight ?? Infinity, clampSide(sh * scale))
    }
  } else {
    throw new ToolError('Choose how to resize.')
  }

  if (width > MAX_SIDE || height > MAX_SIDE) {
    throw new ToolError(`The result would be ${size(width, height)}. The largest side allowed is ${px(MAX_SIDE)} px.`)
  }
  const enlarged = width > sw || height > sh
  if (enlarged && !allowUpscale) {
    throw new ToolError(
      `This image is ${size(sw, sh)}, smaller than the ${size(width, height)} you asked for. Turn on “Allow enlarging” to make it bigger.`,
    )
  }
  if (enlarged) notes.push(ENLARGE_NOTE)
  return { width, height, unchanged: width === sw && height === sh, enlarged, notes }
}

/**
 * Keeps width and height in step while the aspect ratio is locked. `ratio` is width / height of the reference
 * image (the first one in the list). `changed` says what the user just touched:
 *   'width' or 'height'  that side is the driver, and the other is worked out
 *   'lock', 'mode', 'files'  the current driver is applied again
 * Returns the fields to change ({} when nothing follows), including the new driver.
 */
export function linkSizes(values, ratio, changed) {
  const driver = changed === 'width' || changed === 'height' ? changed : values.driver === 'height' ? 'height' : 'width'
  const patch = changed === 'width' || changed === 'height' ? { driver } : {}
  if (!values.lock || !(ratio > 0)) return patch
  if (driver === 'width' && values.width !== null && values.width !== undefined && Number.isFinite(values.width)) {
    return { ...patch, height: clampSide(values.width / ratio) }
  }
  if (driver === 'height' && values.height !== null && values.height !== undefined && Number.isFinite(values.height)) {
    return { ...patch, width: clampSide(values.height * ratio) }
  }
  return patch
}

/** Which output format to use. 'original' keeps PNG, JPG and WebP as they are; anything else is saved as PNG, and says so. */
export function chooseFormat(choice, sourceType, capabilities) {
  if (choice !== 'original') return { id: choice, note: null }
  if (OUTPUT_FORMATS.includes(sourceType) && (!capabilities || capabilities.encode[sourceType])) {
    return { id: sourceType, note: null }
  }
  const was = getFormat(sourceType)?.label
  return { id: 'png', note: `${was ?? 'This image type'} can't be saved in its own format here, so it was saved as PNG.` }
}

/**
 * Resizes one image. options: { mode, percent, width, height, lock, driver, maxWidth, maxHeight, allowUpscale,
 * format ('original'|'png'|'jpeg'|'webp'), quality, background, capabilities, signal, onProgress }.
 * Returns { blob, width, height, sourceWidth, sourceHeight, unchanged, notes }. Throws ToolError with a readable message.
 */
export async function resizeImage(file, options, env) {
  const { format: choice = 'original', quality = 85, background = 'white', capabilities, signal, onProgress } = options
  if (choice !== 'original') resolveOutputFormat(choice, capabilities) // an impossible format fails before any work
  const stage = (from, to) => (onProgress ? (fraction) => onProgress(from + (to - from) * fraction) : undefined)

  let plan = null
  let decoded = null
  try {
    decoded = await decodeToSurface(file, env, {
      capabilities,
      signal,
      onProgress: stage(0, 0.5),
      scaleTo: (source) => {
        plan = planResize(source, options)
        return { width: plan.width, height: plan.height }
      },
    })
    const format = chooseFormat(choice, decoded.type, capabilities)
    const encoded = await encodeSurface(
      decoded.surface,
      { format: format.id, quality, background, capabilities, signal, onProgress: stage(0.5, 1) },
      env,
    )
    return {
      blob: encoded.blob,
      format: format.id,
      width: decoded.width,
      height: decoded.height,
      sourceWidth: decoded.sourceWidth,
      sourceHeight: decoded.sourceHeight,
      unchanged: plan.unchanged,
      notes: [...decoded.notes, ...plan.notes, ...(format.note ? [format.note] : []), ...encoded.notes],
    }
  } finally {
    decoded?.release()
  }
}

/** Resizes a batch with common settings. One file at a time; a bad file is reported and the rest still run. */
export async function resizeImages(files, options, env) {
  const { signal, onProgress, ...resizing } = options
  const result = await processEach(
    files,
    async (file, { onProgress: reportFile }) => {
      const resized = await resizeImage(file, { ...resizing, signal, onProgress: reportFile }, env)
      await env.yieldToUI?.()
      return {
        name: outputName(file.name, {
          extension: getFormat(resized.format).extension,
          suffix: `-${resized.width}x${resized.height}`,
        }),
        blob: resized.blob,
        notes: resized.notes,
        details: [
          resized.unchanged
            ? `Size unchanged: ${size(resized.width, resized.height)}`
            : `Resized from ${size(resized.sourceWidth, resized.sourceHeight)} to ${size(resized.width, resized.height)}`,
        ],
        width: resized.width,
        height: resized.height,
        sourceWidth: resized.sourceWidth,
        sourceHeight: resized.sourceHeight,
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

/** The size of an image as it will be drawn (EXIF rotation applied), or null if the browser cannot open it. */
export async function measureImage(file, env) {
  let bitmap = null
  try {
    bitmap = await env.decode(file)
    return bitmap.width > 0 && bitmap.height > 0 ? { width: bitmap.width, height: bitmap.height } : null
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}
