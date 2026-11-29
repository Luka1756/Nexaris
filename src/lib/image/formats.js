// The image formats the converter knows about. Pure data, no browser APIs.
//
// `lossy` formats take a quality setting. `transparency` says what the format can store:
//   'full' = real alpha channel, 'binary' = each pixel fully transparent or opaque, 'none' = nothing.

export const FORMATS = [
  { id: 'png', label: 'PNG', mime: 'image/png', extension: 'png', lossy: false, transparency: 'full' },
  { id: 'jpeg', label: 'JPG', mime: 'image/jpeg', extension: 'jpg', lossy: true, transparency: 'none' },
  { id: 'webp', label: 'WebP', mime: 'image/webp', extension: 'webp', lossy: true, transparency: 'full' },
  { id: 'avif', label: 'AVIF', mime: 'image/avif', extension: 'avif', lossy: true, transparency: 'full' },
  { id: 'gif', label: 'GIF', mime: 'image/gif', extension: 'gif', lossy: false, transparency: 'binary' },
]

export const getFormat = (id) => FORMATS.find((format) => format.id === id) ?? null

export const isLossy = (id) => getFormat(id)?.lossy === true

/** File extensions the converter accepts as input (JPEG has several spellings). */
export const INPUT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'webp', 'avif', 'gif']

export const INPUT_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif']

export const INPUT_LABEL = 'PNG, JPG, WebP, AVIF or GIF images'
