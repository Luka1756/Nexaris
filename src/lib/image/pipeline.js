// The two stages every image tool shares:
//
//   decodeToSurface(file, env, options)   file  ->  a surface holding the picture
//   encodeSurface(surface, options, env)  a surface  ->  a Blob in the chosen format
//
// An image tool is "decode, do something to the surface, encode". The converter does nothing in the
// middle; a future resizer, cropper or editor draws into a new surface between the two calls. Neither
// stage is duplicated: decoding (with animation detection and clear errors) and encoding (transparency,
// the JPG background fill, GIF encoding, verifying the result really is the requested format) live here.
//
// Everything browser-specific comes in through `env`, so the logic is unit tested in Node:
//   env.decode(file)                  Promise<{ width, height, close() }>   throws if the file cannot be decoded
//   env.createSurface(width, height)  a surface (see below)
//   env.yieldToUI()                   optional; lets the page repaint and handle clicks
//
// A surface is a pixel area (a canvas in the browser):
//   width, height
//   drawImage(source, region?)        draw a decoded bitmap; see "regions" below
//   drawSurface(other, region?)       draw another surface the same way
//   fillBehind(css)                   paint a colour behind everything already drawn
//   readRows(y, rows)                 RGBA bytes of that band of rows (never the whole image at once)
//   toBlob(mime, quality)             Promise<Blob|null>, encoded by the browser
//   release()                         free the pixels; safe to call more than once
//
// Regions. Without a region the source is drawn at its own size in the top left corner. A region is
// { sx, sy, sw, sh, dx, dy, dw, dh }: the part of the source to take (default: all of it) and where to put it
// (default: the whole surface). Leave out any field to get its default.
//
// Ownership and memory. decodeToSurface hands the surface to the caller, who must call release() on the
// result (use try/finally). The decoded bitmap is released as soon as it has been drawn, so a large
// image is never held twice. Pixels are only read in bands (transparency check, GIF encoding), never as
// one whole-image copy. canvas.toBlob is done by the browser, which manages its own memory for it.
//
// Scaling. decodeToSurface can scale while it draws (option `scaleTo`, see below), stepping down by at most
// half at a time (scale.js) so a large photo is never copied onto a full-size canvas of its own.
//
// Progress. Each stage reports its own progress from 0 to 1 through options.onProgress. Callers that run
// both stages scale the two ranges into one (see convertImage). Cancellation: both stages stop at the next
// step when options.signal aborts, with an AbortError, and release what they hold.

import { ToolError, isAbortError, throwIfAborted } from '../../utils/errors.js'
import { sniffBytes } from '../../utils/files.js'
import { detectAnimation } from './animation.js'
import { getFormat } from './formats.js'
import { encodeGifBanded } from './gif.js'
import { scaleToSurface } from './scale.js'
import { scanTransparency } from './transparency.js'

export const BACKGROUNDS = {
  white: { css: '#ffffff', name: 'white' },
  black: { css: '#000000', name: 'black' },
}

export function animationNote(type) {
  return `This is an animated ${getFormat(type)?.animatedLabel ?? 'image'}. Only its first frame is converted, so the result is a still image.`
}

const tooLarge = (width, height) =>
  new ToolError(`This image (${width} × ${height} px) is too large for your browser to convert.`)

function decodeFailure(file, type, capabilities) {
  if (type && capabilities && capabilities.decode[type] === false) {
    return `This browser can't open ${getFormat(type)?.label ?? type} images, so “${file.name}” can't be converted here. Try a current version of Chrome, Edge, Firefox or Safari.`
  }
  return `“${file.name}” couldn't be read as an image. It may be damaged, or not really the type its name says.`
}

/**
 * Looks up an output format and checks this browser can create it. Throws a ToolError the user can read.
 * Tools call this before doing any work, so an impossible request fails at once.
 */
export function resolveOutputFormat(formatId, capabilities) {
  const format = getFormat(formatId)
  if (!format) throw new ToolError('Choose an output format.')
  if (capabilities && !capabilities.encode[format.id]) {
    throw new ToolError(`This browser can't create ${format.label} files. Choose another format.`)
  }
  return format
}

/**
 * Stage 1. Decodes a file and draws it onto a new surface.
 *
 * options: { capabilities, signal, onProgress, size: { width, height }, region, scaleTo }
 *   size    the surface dimensions; default is the size of the decoded image
 *   scaleTo ({ width, height }) => { width, height }: called once the image is decoded, with its size, to say what size
 *           the surface should be. The image is then scaled to that size in high-quality steps. It may throw a ToolError
 *           (for example "too small to enlarge") before anything is allocated. Cannot be combined with size or region.
 *   region  which part of the image to draw and where (see "Regions" above). When `size` is given
 *           without a destination in `region`, the image fills the whole surface.
 *
 * Returns { surface, width, height, sourceWidth, sourceHeight, type, animated, notes, release }.
 * `type` is the sniffed format of the file ('png', 'heic'...) or null; `notes` holds the animation
 * remark when the file is animated (only its first frame is used). The caller owns the surface and must
 * call release(). Throws a ToolError with a readable message when the file cannot be used.
 */
export async function decodeToSurface(file, env, options = {}) {
  const { capabilities, signal, onProgress, size, region, scaleTo } = options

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
    const { width: sourceWidth, height: sourceHeight } = bitmap
    if (!sourceWidth || !sourceHeight) throw new ToolError(decodeFailure(file, type, capabilities))
    onProgress?.(0.5)

    const target = scaleTo ? scaleTo({ width: sourceWidth, height: sourceHeight }) : null
    const width = target?.width ?? size?.width ?? sourceWidth
    const height = target?.height ?? size?.height ?? sourceHeight
    try {
      if (target) {
        surface = await scaleToSurface(env, bitmap, target, { signal })
      } else {
        surface = env.createSurface(width, height)
        surface.drawImage(bitmap, size ? { dw: width, dh: height, ...region } : region)
      }
    } catch (error) {
      if (error instanceof ToolError || isAbortError(error)) throw error
      throw tooLarge(width, height)
    }
    bitmap.close()
    bitmap = null
    throwIfAborted(signal)
    onProgress?.(1)

    const owned = surface
    surface = null // from here on the caller releases it
    return {
      surface: owned,
      width,
      height,
      sourceWidth,
      sourceHeight,
      type,
      animated,
      notes: animated ? [animationNote(type)] : [],
      release: () => owned.release(),
    }
  } finally {
    bitmap?.close()
    surface?.release()
  }
}

async function verifyEncoding(blob, format) {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer())
  if (sniffBytes(head) !== format.id) {
    throw new ToolError(`This browser can't create ${format.label} files, so nothing was converted. Choose another format.`)
  }
}

/**
 * Stage 2. Encodes a surface in the requested format and checks the result really is that format.
 *
 * options: { format, quality (1-100), background ('white'|'black'), capabilities, signal, onProgress }
 *   background is the colour used behind transparent areas when the format (JPG) cannot store them.
 *
 * Returns { blob, width, height, notes } where notes are plain-language remarks about what changed
 * (transparency filled, soft edges hardened, colours reduced). The surface is NOT released; its owner does that.
 */
export async function encodeSurface(surface, options, env) {
  const { format: formatId, quality = 85, background = 'white', capabilities, signal, onProgress } = options
  const format = resolveOutputFormat(formatId, capabilities)
  const { width, height } = surface

  throwIfAborted(signal)
  onProgress?.(0)

  const notes = []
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
  onProgress?.(0.25)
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
        onProgress: (fraction) => onProgress?.(0.25 + fraction * 0.75),
      })
    } catch (error) {
      if (error instanceof ToolError || isAbortError(error)) throw error
      throw tooLarge(width, height)
    }
    blob = new Blob([gif.bytes], { type: format.mime })
    if (gif.partialAlpha) notes.push('GIF supports only fully transparent or fully solid pixels, so soft edges were hardened.')
    if (gif.reducedColours) notes.push('GIF is limited to 256 colours, so colours were reduced. Photos and gradients can show banding.')
  } else {
    blob = await surface.toBlob(format.mime, format.lossy ? Math.min(100, Math.max(1, quality)) / 100 : undefined)
    if (!blob) throw tooLarge(width, height)
  }
  throwIfAborted(signal)
  await verifyEncoding(blob, format)
  onProgress?.(1)
  return { blob, width, height, notes }
}
