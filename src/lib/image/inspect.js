// Checks made as soon as a file is added, so problems show up before the user presses Convert.

import { detectAnimation } from './animation.js'
import { animationNote } from './convert.js'

const LABELS = { avif: 'AVIF', webp: 'WebP' }

/** Returns warnings for one file: animated images, and formats this browser cannot open. */
export async function inspectImage(file, capabilities) {
  const { type, animated } = await detectAnimation(file)
  const notes = []
  if (animated) notes.push(animationNote(type))
  if (type && capabilities.decode[type] === false) {
    notes.push(`This browser can't open ${LABELS[type] ?? type} images, so this file can't be converted here.`)
  }
  return notes
}
