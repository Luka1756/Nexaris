# Image Compressor

Makes PNG, JPG and WebP files smaller (and GIF or AVIF files, which are saved as PNG), in the browser, either by quality or to a target file size. Built on the shared tool foundation ([tool-foundation.md](tool-foundation.md)) and the shared image pipeline ([image-converter.md](image-converter.md)).

Code: `src/tools/edit/image-compressor.js` (UI wiring) and `src/lib/image/`:

| File | Purpose |
|---|---|
| `compress.js` | `compressImage` (one image), `compressImages` (a batch), the target-size search, result statuses, `summariseBatch` |
| `png.js` | The PNG writer: smaller pixel formats, adaptive row filters, deflate through `CompressionStream`, optional palette reduction |
| `metadata.js` | Detects colour profiles and embedded details (EXIF, text, XMP) in PNG, JPEG and WebP headers |
| `compress-settings.js` | The settings fields and the three presets |
| `gif.js` | Its median-cut quantiser is now exported and reused for PNG colour reduction |
| `resize.js` | `chooseFormat` (which format "same as the original" means) is reused |

Shared components gained two optional things other tools can ignore: `createFileWorkflow` accepts `summarize(outputs, failures)` for the line above the results, and an output may carry `status: { kind, label }`, shown as text with an icon (never colour alone).

## Modes

**Quality.** A slider (1–100) for JPG and WebP, with three presets that fill in real settings:

| Preset | JPG / WebP quality | PNG colours |
|---|---|---|
| Light | 90 | Kept |
| Balanced (default) | 80 | Kept |
| Strong | 60 | Reduced to 256 (lossy, labelled) |

Choosing a preset sets the fields; changing a field afterwards makes the preset "Custom" (or selects a preset again if the values match one). The settings, not the preset name, are what is used. The slider help says that each format has its own scale: the same number gives a different look and size in JPG and WebP. PNG has no quality slider anywhere.

**Target file size.** The user enters a size in KB or MB (1 KB to 1 GB). For JPG and WebP the tool searches for the highest quality whose file is at or under the target: a binary search over quality 5–100, at most 8 encodes, all from the same decoded image (no re-decoding). A result within 5% under the target is accepted without searching further. It aims at the target and never promises it:

- reached: status *Compressed*, with the quality found;
- not reachable (even quality 5 is over): the smallest result is delivered, status *Target not reached*, and the batch summary counts the miss;
- the file is already under the target: it is returned unchanged without being decoded.

PNG cannot be given a target, because there is no quality to lower. A PNG in target mode is still optimised, and if it is over the target the result says so and why.

## Formats

- **JPG and WebP:** encoded by the browser at the quality given, then checked by their first bytes. A file is never named or reported as a format it does not contain. Only formats this browser can really encode are offered.
- **Same as the original** keeps PNG, JPG and WebP. GIF and AVIF are saved as PNG, and the result says so.
- **Transparency:** PNG and WebP keep it. JPG cannot, so transparent areas are filled with white or black (the user's choice) and the result says so.

### PNG: what is done, measured

PNG is lossless, and the browser's `canvas.toBlob('image/png')` is a quick encoder, so there is real room to do better without a dependency. `png.js` writes the PNG itself from the decoded pixels:

1. **Smaller pixel format, exactly.** At most 256 colours (screenshots, icons, graphics, greyscale): an indexed PNG with 1, 2, 4 or 8 bits per pixel, with transparency in a `tRNS` chunk. No transparent pixels: RGB instead of RGBA.
2. **Adaptive row filters.** Each row uses whichever of PNG's five filters gives the smallest sum of absolute differences (palette images are left unfiltered, as is usual).
3. **Deflate by the browser** (`CompressionStream('deflate')`, which gives the zlib stream PNG needs). No library is added. It cannot be given a compression level, so this is the browser's default level, not the strongest a dedicated optimiser such as oxipng would reach.

Measured in Chrome 153 against the browser's own PNG encoder, on synthetic 800 × 600 images (decoded back and compared pixel for pixel; the numbers are a guide, real files vary):

| Image | Browser encoder | This writer | Smaller |
|---|---|---|---|
| Flat colours and text (more than 256 colours from anti-aliasing) | 176 KB | 144 KB | 18% |
| Smooth gradient | 540 KB | 142 KB | 74% |
| Noisy "photo" | 1,070 KB | 755 KB | 29% |
| Icon with transparency | 24 KB | 7 KB | 71% |
| Greyscale "photo" | 600 KB | 411 KB | 32% |

These compare against the browser's encoder, not against a PNG that was already optimised by another tool. If the result is not smaller than the file that was added, the original is kept (see below). Photos saved as PNG barely shrink; saving them as JPG or WebP is the real fix, and the help says so.

**Reduce PNG colours (lossy)** is a separate, off-by-default option (and part of the Strong preset). It quantises an image that has more colours than the chosen palette (256, 128, 64, 32 or 16) with the median-cut used for GIF, with no dithering, so gradients and photos can band. It is never silent: the result says "Colours were reduced to N (lossy)". It is skipped, with a note, for images with soft (partly transparent) edges, which a palette would damage. Images that already fit the palette are written exactly. If reducing would not make the file smaller (smooth images can compress better in full colour), the lossless version is kept and the result says so.

**Verified exactness.** The unit tests decode our PNGs with an independent decoder (`node:zlib`) and compare every pixel; the browser tests decode the downloaded file in Chrome and compare it with the original. What "exact" means is limited to the pixels the browser showed us: see the limitations below.

## Safeguards and statuses

Every result is compared with the original file.

| Status | Meaning | What is delivered |
|---|---|---|
| Compressed | Really smaller | The new file, named `name-compressed.ext` |
| Target not reached | Smaller than the original but over the target | The smallest result |
| Unchanged | Same size as the original, or already under the target | The original file, own name |
| Original kept | The result would have been larger | The original file, own name |

The original is returned as the same `File` object, with no copy in memory. Each result shows the original and compressed previews, the sizes, bytes saved and percentage saved, the status, and any notes; the summary above the results shows totals, the saving and how many files were compressed, kept or missed the target. Output names are made unique within the batch, a compressed file never has the name of its original, and the extension is that of the format really produced.

## Metadata and colour profiles

Compressing redraws the picture, so nothing is copied from the original except the pixels (EXIF orientation is applied by the browser when decoding, so photos stay upright). `metadata.js` reads the start of each file to find out, and the result mentions only what was really there:

- embedded details (EXIF, text, XMP, IPTC) are not kept, and the browser tests confirm the data is absent from the output;
- the original's colour profile is not copied. Chrome's JPEG and WebP encoders write a profile of their own, so the output can still contain one; the note says "the browser may add its own", and colours can look slightly different in some apps. This behaviour is browser specific.

No claim is made that colours or metadata were preserved.

## Memory and cancellation

Files run one at a time. A file is decoded once; trial encodes reuse that surface; only the best and the latest candidate files are held; the surface is released in a `finally`. The PNG writer reads pixels in bands of about one million pixels and hands each band to the compressor, so beyond the canvas it holds about one band, one row and the compressed output (the filter step tries five filters per row, so a very large RGB image takes a few seconds). Cancel is honoured between bands, encodes and files, and preview URLs are revoked when results change, are re-run or cleared.

## Limitations

- Processing is on the main thread. It yields between bands and between target-search encodes, but a single `toBlob` call or the browser's decoding cannot be interrupted, so Cancel can lag on very large images.
- The canvas holds the full image (about 4 bytes per pixel), so very large images can fail on some devices, especially Safari on iOS. Such an image is reported as too large for this browser and the rest of the batch continues. There is no size limit of our own.
- PNG output depends on `CompressionStream` (Chrome 80, Firefox 113, Safari 16.4 and later). Without it the standard encoder is used, the result says so, and the saving may be small.
- PNG pixels are what the browser decoded: 16-bit images become 8-bit, a colour profile or gamma in the file may change colours as the browser applies it, and a partly transparent pixel can differ by a rounding step because the canvas stores colour premultiplied by alpha. Fully opaque and fully transparent images round-trip exactly.
- Target size searches quality only. It does not resize the image or reduce PNG colours to hit a target.
- Quality numbers are not comparable between JPG and WebP, or between browsers.
- Animated GIF, WebP and PNG files are compressed as a still image of their first frame.
- GIF output is not offered (use the Image Converter).

## Tests

- `tests/image-png.test.js`: layouts, exactness (independent decoder), bit depths, transparency, bands, colour reduction rules, cancellation, progress.
- `tests/image-compress.test.js`: quality mode, per-format behaviour, target search (including unreachable and already-under), statuses (compressed, larger, unchanged), PNG handling, transparency, format verification, resources, large-image failure, cancellation, progress, batches, names, summary, presets, settings, metadata detection.
- `tests/e2e/image-compressor.mjs`: the production build in Chrome with real images: every mode and preset, real output bytes and pixels, the safeguards, a failing file, ZIP, a 24-megapixel PNG, cancellation and object-URL cleanup, mobile and dark mode, axe, and that nothing leaves the site.
