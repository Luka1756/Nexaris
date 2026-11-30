// The one place that describes image formats. Pure data, no browser APIs.
//
// FORMATS are the formats the converter can write. Everything about them lives here: labels, file
// extensions, MIME types, quality and transparency behaviour, how this browser is probed for them,
// and the text shown in the settings. Capability detection, settings, the conversion pipeline, content
// sniffing and file validation all read from this list instead of keeping their own copies.
//
//   id             how the format is named in code, and what sniffBytes() returns for its files
//   label          shown to people ("JPG")        typeName   used in "looks like a ___ file" messages
//   extension      the extension of files we write
//   inputExtensions every extension accepted as input (JPEG has several spellings)
//   mime           MIME type
//   lossy          takes a quality setting
//   transparency   'full' = real alpha channel, 'binary' = each pixel fully transparent or opaque, 'none'
//   encode/decode  'always' = every browser that runs this site can (or we write it ourselves);
//                  'probe'  = ask the browser (see capabilities.js and browser.js)
//   decodeSample   a tiny valid image used to ask the browser "can you open this format?"
//   animatedLabel  how an animated file of this type is named in messages; absent = not detected as animated
//   brands         ISO media brands that identify the format
//   hint           help text under the format picker

export const FORMATS = [
  {
    id: 'png',
    label: 'PNG',
    typeName: 'PNG',
    mime: 'image/png',
    extension: 'png',
    inputExtensions: ['png'],
    lossy: false,
    transparency: 'full',
    encode: 'always',
    decode: 'always',
    animatedLabel: 'PNG (APNG)',
    hint: 'Lossless and keeps transparency. Files can be large for photos.',
  },
  {
    id: 'jpeg',
    label: 'JPG',
    typeName: 'JPEG',
    mime: 'image/jpeg',
    extension: 'jpg',
    inputExtensions: ['jpg', 'jpeg', 'jpe', 'jfif'],
    lossy: true,
    transparency: 'none',
    encode: 'probe',
    decode: 'always',
    hint: 'Small files for photos and works almost everywhere. It cannot store transparency.',
  },
  {
    id: 'webp',
    label: 'WebP',
    typeName: 'WebP',
    mime: 'image/webp',
    extension: 'webp',
    inputExtensions: ['webp'],
    lossy: true,
    transparency: 'full',
    encode: 'probe',
    decode: 'probe',
    decodeSample: 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAEAAQAcJaQAA3AA/v3AgAA=',
    animatedLabel: 'WebP',
    hint: 'Small files and keeps transparency. Supported by current browsers and most apps.',
  },
  {
    id: 'avif',
    label: 'AVIF',
    typeName: 'AVIF',
    mime: 'image/avif',
    extension: 'avif',
    inputExtensions: ['avif'],
    lossy: true,
    transparency: 'full',
    encode: 'probe',
    decode: 'probe',
    decodeSample:
      'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A=',
    brands: ['avif', 'avis'],
    hint: 'Very small files and keeps transparency, but not every app can open AVIF yet.',
  },
  {
    id: 'gif',
    label: 'GIF',
    typeName: 'GIF',
    mime: 'image/gif',
    extension: 'gif',
    inputExtensions: ['gif'],
    lossy: false,
    transparency: 'binary',
    encode: 'always', // written by our own encoder (src/lib/image/gif.js), since browsers cannot encode GIF
    decode: 'always',
    animatedLabel: 'GIF',
    hint: 'A still image with at most 256 colours and on/off transparency. Animation is not created.',
  },
]

// Image types we can recognise from their bytes (so a renamed file is named correctly in messages)
// but do not convert. `genericBrands` are brands shared by several formats: HEIF files and some
// AVIF files both use them, so they only say "HEIF family" and the other brands decide.
export const RECOGNISED_ONLY = [
  {
    id: 'heic',
    typeName: 'HEIC/HEIF',
    inputExtensions: ['heic', 'heif'],
    brands: ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'],
    genericBrands: ['mif1', 'msf1'],
  },
  { id: 'bmp', typeName: 'BMP', inputExtensions: ['bmp'] },
  { id: 'svg', typeName: 'SVG', inputExtensions: ['svg'] },
]

/** Every image type we can recognise, converted or not. */
export const IMAGE_TYPES = [...FORMATS, ...RECOGNISED_ONLY]

export const getFormat = (id) => FORMATS.find((format) => format.id === id) ?? null

export const getImageType = (id) => IMAGE_TYPES.find((type) => type.id === id) ?? null

export const isLossy = (id) => getFormat(id)?.lossy === true

/** File extensions the converter accepts as input. */
export const INPUT_EXTENSIONS = FORMATS.flatMap((format) => format.inputExtensions)

export const INPUT_MIME_TYPES = FORMATS.map((format) => format.mime)

const labels = FORMATS.map((format) => format.label)
export const INPUT_LABEL = `${labels.slice(0, -1).join(', ')} or ${labels.at(-1)} images`
