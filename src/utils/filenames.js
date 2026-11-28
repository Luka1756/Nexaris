// Safe, sensible filenames for downloads. Pure functions (no browser APIs).

const MAX_BASE_LENGTH = 120
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i
const UNSAFE_CHARACTERS = /[\\/:*?"<>|\u0000-\u001f\u007f]/g

/** "photo.final.png" -> { base: "photo.final", extension: "png" }. No dot, or a leading dot only, means no extension. */
export function splitName(name) {
  const lastSegment = String(name).split(/[\\/]/).pop()
  const dot = lastSegment.lastIndexOf('.')
  if (dot <= 0 || dot === lastSegment.length - 1) return { base: lastSegment, extension: '' }
  return { base: lastSegment.slice(0, dot), extension: lastSegment.slice(dot + 1) }
}

/**
 * Makes a name safe to save on Windows, macOS and Linux: no path parts, no reserved characters,
 * no leading or trailing dots and spaces, no reserved device names, bounded length.
 */
export function sanitizeFilename(name, fallback = 'file') {
  const { base, extension } = splitName(name)
  let cleanBase = base
    .replace(UNSAFE_CHARACTERS, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, MAX_BASE_LENGTH)
    .trim()
  if (!cleanBase) cleanBase = fallback
  if (RESERVED_WINDOWS_NAMES.test(cleanBase)) cleanBase = `_${cleanBase}`
  const cleanExtension = extension.replace(UNSAFE_CHARACTERS, '').replace(/\s+/g, '').slice(0, 16)
  return cleanExtension ? `${cleanBase}.${cleanExtension}` : cleanBase
}

/**
 * Builds an output name from the original: outputName("holiday.png", { extension: "webp" }) -> "holiday.webp",
 * outputName("holiday.png", { extension: "jpg", suffix: "-small" }) -> "holiday-small.jpg".
 * Without `extension` the original extension is kept.
 */
export function outputName(originalName, { extension, suffix = '' } = {}) {
  const { base, extension: originalExtension } = splitName(originalName)
  const finalExtension = (extension ?? originalExtension).replace(/^\./, '')
  return sanitizeFilename(finalExtension ? `${base}${suffix}.${finalExtension}` : `${base}${suffix}`)
}

/** Makes names unique, ignoring case: ["a.png", "a.png", "A.png"] -> ["a.png", "a (2).png", "A (3).png"]. */
export function uniqueNames(names) {
  const seen = new Map()
  return names.map((name) => {
    const key = name.toLowerCase()
    const count = (seen.get(key) ?? 0) + 1
    seen.set(key, count)
    if (count === 1) return name
    const { base, extension } = splitName(name)
    return extension ? `${base} (${count}).${extension}` : `${base} (${count})`
  })
}
