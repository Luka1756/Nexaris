# Image Converter

Converts PNG, JPG, WebP, AVIF and GIF images to PNG, JPG, WebP, AVIF or GIF, in the browser. Built on the shared tool foundation ([tool-foundation.md](tool-foundation.md)).

Code: `src/tools/convert/image-converter.js` (UI wiring) and `src/lib/image/` (logic, unit tested):

| File | Purpose |
|---|---|
| `formats.js` | The five formats: extension, MIME type, lossy or not, what transparency they can store |
| `capabilities.js` | Works out which formats this browser can decode and encode (probes are injected, so it is testable) |
| `browser.js` | The real probes, canvas and `createImageBitmap` |
| `convert.js` | Decode, draw, check transparency, encode, verify; batch conversion with unique names |
| `gif.js` | A small still-image GIF encoder (browsers cannot encode GIF). Two passes over the image in bands, with streaming LZW, so it never holds the whole image |
| `animation.js` | Detects animated GIF, WebP and APNG without reading whole files |
| `transparency.js` | Finds transparent pixels in bands, without copying the whole image |
| `settings.js` | Builds the settings fields from the detected capabilities |
| `inspect.js` | Warnings shown when a file is added |

## How it handles the awkward parts

- **Capabilities are detected, not assumed.** `canvas.toBlob` silently returns a PNG for formats it cannot encode, so each format is probed and the result's first bytes are checked. Only formats that really encode are offered. Every converted file is checked the same way, so a file is never named `.avif` unless it is an AVIF. Chrome, Edge and Firefox currently differ on AVIF encoding; GIF is written by our own encoder everywhere.
- **Decoding** uses `createImageBitmap`. WebP and AVIF decoding is probed with tiny sample images; a file the browser cannot open is flagged when added and fails with a clear message instead of a generic one.
- **Transparency.** PNG, WebP and AVIF keep it. GIF keeps it as on/off (soft edges are hardened, and the user is told). JPG cannot, so transparent areas are filled with white or black (the user's choice) and the result says so, but only for images that really had transparency.
- **GIF output** is a single frame with at most 256 colours (median cut, no dithering), so photos and gradients can band. The user is told when colours were reduced.
- **Animation.** Animated GIF, WebP and APNG inputs are detected when added. Only the first frame is converted (the browser decodes one frame), and the file list and the result both say so.
- **Memory.** Files are converted one at a time. The decoded bitmap is released once it is drawn, and the canvas is shrunk to zero afterwards, including after errors and cancellation. What is held while a file converts:
  - *Every format:* the canvas itself. The browser keeps about 4 bytes per pixel for it (a 24-megapixel image is roughly 96 MB). This cannot be avoided with the canvas API and is why very large images can fail on some browsers.
  - *PNG, JPG, WebP, AVIF:* the browser's `canvas.toBlob` does the encoding. Its working memory is managed by the browser, and we do not limit it. These formats have no pixel limit of ours.
  - *Transparency check (all formats):* pixels are read in bands of about one million pixels, never as a whole-image copy.
  - *GIF:* our own encoder works in two passes over the canvas, again in bands of about one million pixels. Pass 1 collects colours, pass 2 turns each band into palette indices and compresses it straight away. Beyond the canvas it needs one band (about 5 MB), a 128 KB colour histogram and the GIF being written, so memory does not grow with the pixel count except through the size of the output file. There is no GIF-specific pixel limit; the only limit is the GIF format's own 65,535 pixels per side, reported with a clear message.
- **Size.** Each result shows original size, converted size and the percentage change, including when the file got bigger.

## Limitations

- Conversion runs on the main thread. The page yields between stages, and between bands when writing a GIF, so it stays usable and Cancel is honoured within about one band's work. Cancel cannot interrupt a single `canvas.toBlob` call (PNG, JPG, WebP, AVIF) or the browser's decoding; for very large images those steps can still make the page unresponsive for a few seconds.
- The canvas holds the full image in memory for every format, so the practical size limit is set by the browser's canvas limits and available memory, not by Nexaris.
- Canvas size limits vary by browser (Safari on iOS is the strictest). An image the browser cannot draw is reported as too large.
- Animation is not preserved or created.
- HEIC/HEIF, BMP, TIFF and SVG inputs are not accepted.
- Lossy re-encoding (for example JPG to JPG) loses quality again; the result says when a file was already in the chosen format.
