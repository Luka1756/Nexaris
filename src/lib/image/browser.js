// The browser side of the converter: canvas, createImageBitmap and the capability probes.
// Everything runs locally; no image data leaves the page.

import { sniffBytes } from '../../utils/files.js'

function base64ToBlob(base64, type) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type })
}

async function decodeBitmap(file) {
  try {
    // Respect the photo's rotation (EXIF), like an <img> element does.
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    return createImageBitmap(file) // browsers that do not know the option
  }
}

export function createBrowserEnv() {
  return {
    decode: decodeBitmap,

    createSurface(width, height, { verify = false } = {}) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('No 2D canvas')
      // Smooth scaling at the best quality the browser offers; only matters when something is drawn at another size.
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      // Browsers silently give a blank canvas when it is bigger than they support. With `verify`, check that the
      // last pixel can really be written and read back, so the caller gets an error instead of an empty picture.
      if (verify) {
        context.fillStyle = '#000'
        context.fillRect(width - 1, height - 1, 1, 1)
        const works = context.getImageData(width - 1, height - 1, 1, 1).data[3] === 255
        context.clearRect(width - 1, height - 1, 1, 1)
        if (!works) {
          canvas.width = 0
          canvas.height = 0
          throw new Error('Canvas too large')
        }
      }

      // Without a region the source is drawn at its own size in the top left corner. With one, take
      // (sx, sy, sw, sh) from the source and put it at (dx, dy, dw, dh); omitted fields default to the
      // whole source and the whole surface.
      const draw = (source, region) => {
        if (!region) return context.drawImage(source, 0, 0)
        const { sx = 0, sy = 0, sw = source.width - sx, sh = source.height - sy } = region
        const { dx = 0, dy = 0, dw = width - dx, dh = height - dy } = region
        return context.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh)
      }

      const surface = {
        width,
        height,
        canvas,
        drawImage: draw,
        drawSurface: (other, region) => draw(other.canvas, region),
        fillBehind(css) {
          context.globalCompositeOperation = 'destination-over'
          context.fillStyle = css
          context.fillRect(0, 0, width, height)
          context.globalCompositeOperation = 'source-over'
        },
        readRows: (y, rows) => context.getImageData(0, y, width, rows).data,
        toBlob: (mime, quality) => new Promise((resolve) => canvas.toBlob(resolve, mime, quality)),
        release() {
          // Shrinking the canvas frees its pixel memory straight away; doing it twice is harmless.
          canvas.width = 0
          canvas.height = 0
        },
      }
      return surface
    },

    yieldToUI: () => new Promise((resolve) => setTimeout(resolve, 0)),

    /** True only if the browser really produces this format (it silently falls back to PNG otherwise). */
    async canEncode(format) {
      const canvas = document.createElement('canvas')
      canvas.width = 2
      canvas.height = 2
      canvas.getContext('2d').fillRect(0, 0, 2, 2)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, format.mime, 0.8))
      if (!blob || blob.type !== format.mime) return false
      return sniffBytes(new Uint8Array(await blob.slice(0, 1024).arrayBuffer())) === format.id
    },

    async canDecode(format) {
      const sample = format.decodeSample
      if (!sample) return true
      const bitmap = await createImageBitmap(base64ToBlob(sample, format.mime))
      bitmap.close()
      return true
    },
  }
}
