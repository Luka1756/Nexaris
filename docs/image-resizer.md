# Image Resizer

Resizes PNG, JPG, WebP, AVIF and GIF images to a percentage, an exact size, or to fit within limits, and saves them as PNG, JPG or WebP, in the browser. Built on the shared tool foundation ([tool-foundation.md](tool-foundation.md)) and the shared image pipeline ([image-converter.md](image-converter.md)).

Code: `src/tools/edit/image-resizer.js` (UI wiring) and `src/lib/image/`:

| File | Purpose |
|---|---|
| `resize.js` | `planResize` (pure: works out the output size for one image), `linkSizes` (aspect lock), `chooseFormat`, `resizeImage`, `resizeImages`, `measureImage` |
| `scale.js` | `planSteps` and `scaleToSurface`: high-quality scaling in steps that at most halve the image |
| `resize-settings.js` | The settings fields, built from the detected capabilities |
| `pipeline.js` | `decodeToSurface` gained a `scaleTo` option (see below). Nothing else about it changed |
| `browser.js` | `createSurface(w, h, { verify })` and high-quality smoothing on every surface |

Shared components gained small, optional additions that other tools can ignore: `createSettingsPanel` has `setValues(patch)` and passes the changed field id to `onChange`; `createFileWorkflow` accepts `onSettingsChange`, `onFilesChange` and `showOriginals`, and shows `output.details` lines.

## Modes

All settings apply to every image in the batch.

- **Percentage** (1–200%). A slider. Each image is scaled by its own size. Anything above 100% needs "Allow enlarging".
- **Exact size** (width and height, 1–16,384 px, whole numbers). With **Lock aspect ratio** on, typing one side updates the other from the shape of the first image in the list, and the locked side is the one typed last. Each image in a batch gets that width (or height) and works out the other from its own shape. With the lock off, every image becomes exactly that size and is stretched or squashed if its shape differs (the result says so). The size fields start from the first image's size.
- **Fit within** (maximum width and/or height). Each image is made as large as it can be without going over either limit, keeping its shape. Either limit may be left empty; at least one is needed. Rounding can never push a side over a limit. Images already inside the limits are left alone (and the result says they were not enlarged) unless enlarging is allowed.

## Rules that apply everywhere

- **Never zero.** Every side is at least 1 px. A 1% resize of a tiny image gives 1 × 1, never 0.
- **Enlarging is off by default.** Then nothing is made bigger than the original: a size that would enlarge an image fails for that image with a readable reason and the other images still run. With it on, the help text and each enlarged result warn that resizing cannot add detail that was not in the original.
- **Largest side: 16,384 px.** Larger results are refused before any memory is allocated. There is no separate area limit; the browser's own canvas limit decides (see below).
- **Formats.** "Same as the original" keeps PNG, JPG and WebP. GIF and AVIF inputs are saved as PNG (and say so), as is any type this browser cannot write. PNG, JPG and WebP can also be chosen; only those the browser can really encode are offered. Every result is checked by its first bytes, so a file is never named or reported as a format it is not. Extensions follow the format that was produced.
- **Filenames.** `<original name>-<width>x<height>.<extension>`, for example `holiday-1280x720.jpg`. Names are made safe for Windows, macOS and Linux and are made unique within a batch (`photo-50x25 (2).png`).
- **Per image the results show** the original and the resized preview, the original and new dimensions, the original and new file size with the change, and any notes. Failed files are listed by name with the reason. One image gets the before/after slider. Individual downloads and a ZIP (`nexaris-resized-images.zip`) are offered.

## How it scales

`decodeToSurface(file, env, { scaleTo })` decodes the file, calls `scaleTo({ width, height })` with the real decoded size, and builds a surface of the size it returns. Because the planner runs right after decoding and before any surface is allocated, an image that cannot be resized to the request (too small, too large) fails without using memory. It may throw a `ToolError`, which is passed through unchanged.

The image is then scaled by `scaleToSurface` in steps that at most halve each side. Drawing a large image straight to a much smaller canvas makes the browser skip pixels and gives jagged, aliased results; halving repeatedly (with `imageSmoothingQuality = 'high'`) averages them instead. It also means the first surface is never larger than half of the source for a big shrink. At most two surfaces exist at once, each is released as soon as the next is drawn, and the page yields between steps so Cancel is honoured. Enlarging is done in a single smoothed step.

Surfaces made with `{ verify: true }` check that the browser really gave a working canvas. Some browsers return a blank canvas when a size is over their limit instead of throwing; this check turns that into a clear "too large for this browser" message for that image.

## Memory and cancellation

Files are processed one at a time. For each file the decoded bitmap is closed once drawn, intermediate surfaces are released at once, the final surface is released after encoding, and canvases are shrunk to zero, including after errors and after Cancel. Preview URLs are tracked in an object-URL store and revoked when results change, are re-run or cleared, or the files are removed.

## Limitations

- Processing is on the main thread. It yields between steps, and Cancel is honoured between steps and files, but cannot interrupt a single `toBlob` call or the browser's decoding.
- The canvas needs about 4 bytes per pixel, so an enlarged result near 16,384 × 16,384 px (about 1 GB) may fail on some devices. Safari on iOS has the strictest limits. Such an image is reported as too large and the rest of the batch continues.
- Animated GIF, WebP and APNG inputs are resized as a still image of their first frame, and the user is told.
- Output is PNG, JPG or WebP only (AVIF and GIF output belong to the Image Converter).
- With the aspect lock on, the ratio is taken from the first image. If that file cannot be opened by the browser, the lock cannot link the fields and each file is still resized from the values typed.
- EXIF rotation is applied by the browser when decoding, so sizes are those of the image as displayed; other metadata is not kept.

## Tests

- `tests/image-resize.test.js`: planning for every mode (rounding, limits, zero guard, lock, upscale rules, maximum side), step planning, surface counts and release, format choice and verification, filenames, batch isolation, cancellation and cleanup, settings.
- `tests/e2e/image-resizer.mjs`: the production build in Chrome, with real images: every mode, the lock in the UI, validation, enlarging, real output bytes and dimensions, formats, a failing file, ZIP, a 54-megapixel image, cancel and object-URL cleanup, mobile and dark mode, axe, and that nothing leaves the site.
