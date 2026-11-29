// The browser side of the converter: canvas, createImageBitmap and the capability probes.
// Everything runs locally; no image data leaves the page.

import { sniffBytes } from '../../utils/files.js'

// Tiny valid images (2 x 1 pixels) used only to ask the browser "can you open this format?".
const DECODE_SAMPLES = {
  webp: 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAEAAQAcJaQAA3AA/v3AgAA=',
  avif:
    'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A=',
}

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

    createSurface(width, height) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('No 2D canvas')
      return {
        drawImage: (bitmap) => context.drawImage(bitmap, 0, 0),
        fillBehind(css) {
          context.globalCompositeOperation = 'destination-over'
          context.fillStyle = css
          context.fillRect(0, 0, width, height)
          context.globalCompositeOperation = 'source-over'
        },
        readRows: (y, rows) => context.getImageData(0, y, width, rows).data,
        toBlob: (mime, quality) => new Promise((resolve) => canvas.toBlob(resolve, mime, quality)),
        release() {
          canvas.width = 0
          canvas.height = 0
        },
      }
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
      const sample = DECODE_SAMPLES[format.id]
      if (!sample) return true
      const bitmap = await createImageBitmap(base64ToBlob(sample, format.mime))
      bitmap.close()
      return true
    },
  }
}
