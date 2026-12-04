# Video Compressor

Makes MP4 and WebM videos smaller, in the browser, one video at a time. Nothing is uploaded. Built on the shared tool foundation ([tool-foundation.md](tool-foundation.md)); the video code is kept apart from the image pipeline and imports nothing from `src/lib/image/`.

The decision to build it this way, and what was measured before choosing, is in [video-compressor-feasibility.md](video-compressor-feasibility.md) (it is internal engineering documentation; the comparison with FFmpeg.wasm lives only there).

## How it works

The browser's own video codecs (the **WebCodecs** API) do the decoding and encoding, driven by **Mediabunny** (reads and writes the MP4 and WebM containers, schedules frames, reports progress, cancels). No FFmpeg and no server are involved.

| Piece | File |
|---|---|
| Tool page wiring | `src/tools/edit/video-compressor.js` |
| Loads Mediabunny on demand (its own chunk) | `src/lib/video/engine.js` |
| What this browser can encode | `src/lib/video/capabilities.js` |
| Reads a file's tracks | `src/lib/video/probe.js` |
| Presets, bitrate, sizes (pure) | `src/lib/video/presets.js` |
| Decides what the output will contain (pure) | `src/lib/video/plan.js` |
| Checks the finished file against the plan | `src/lib/video/verify.js` |
| The whole job, safeguards, cancel, cleanup | `src/lib/video/compress.js` |
| One job at a time | `src/lib/video/lock.js` |
| Settings fields | `src/lib/video/settings.js` |

For each file: **inspect** (container, codecs, size, duration, frame rate) → **plan** (exact output, or a refusal with the reason) → **encode** (real progress, cancellable) → **verify** (open the result again and compare its tracks with the plan) → **compare sizes** (never deliver a larger file as a success).

## Supported formats

| | Input | Output |
|---|---|---|
| Containers | MP4 (`.mp4`, `.m4v`), WebM (`.webm`) | MP4, WebM |
| Video | Whatever the browser can decode. H.264, VP8, VP9 and AV1 where the browser decodes them. | MP4: H.264. WebM: VP9, or VP8 if VP9 cannot be encoded. |
| Audio | Copied as-is when players handle it well in the output container: AAC or MP3 in MP4, Opus or Vorbis in WebM. Anything else is re-encoded to AAC (MP4) or Opus (WebM) when the browser can, and otherwise the user chooses (see Audio handling). | MP4: AAC or MP3. WebM: Opus or Vorbis. Opus or FLAC in MP4 only if the user explicitly asks to keep it. |

Nothing here is promised in general: the output options are shown only when the browser has just said it can encode them, and an input is refused when the browser cannot decode it. Different browsers and operating systems will differ. In the Chrome used for testing (153, Linux, no GPU) H.264, VP8, VP9 and AV1 can be encoded and decoded, **AAC cannot be encoded** and **HEVC cannot be decoded or encoded**. On the maintainer's Windows Chrome the unit, end-to-end and stress runs also passed; AAC encoding there was not separately recorded.

## Settings

| Setting | Values |
|---|---|
| Save as | MP4 or WebM, only those that can be produced here. Selected to match the input when a file is added. |
| Preset | Light, Balanced (default), Strong, Custom |
| Video bitrate | Custom only: 100 to 50,000 kbps (whole numbers) |
| Size | Original, plus 1080p, 720p, 480p and 360p **only if smaller than the video**. The number is the shorter side, so a portrait 1080×1920 video is "1080p". |
| Audio | Keep audio (the default), Remove audio, and, only when it applies, **Keep the audio as it is, anyway** (Opus or FLAC in MP4 when the browser cannot encode AAC). The list follows the file, the format and the browser. |

### Bitrate presets (not quality levels)

WebCodecs encoders are steered by a target **bitrate**; there is no CRF or constant-quality mode in this implementation, and the tool does not call it one. A preset is a number of bits per pixel per frame:

`bitrate = bits per pixel × width × height × frames per second × codec factor`

| Preset | Bits per pixel per frame | About, for 720p at 30 fps (H.264) |
|---|---|---|
| Light | 0.10 | 2.8 Mbps |
| Balanced | 0.065 | 1.8 Mbps |
| Strong | 0.04 | 1.1 Mbps |

Codec factor: H.264 1.0, VP9 0.8, VP8 1.25. Frame rate is read from the file (30 if unknown; limited to 10–60 for the maths). The result is clamped to 100–50,000 kbps. At an unchanged size a preset is never allowed more than 90% of the source's own video bitrate, and the result says when that happened.

The target is an aim, not a promise. Simple footage often lands under it and detailed footage can land over it. The tool therefore never predicts a size or a visual quality; it measures the result and compares it with the original. Presets are not tuned by eye, and Strong will visibly soften fine detail and fast motion.

### Size

Sizes keep the shape of the picture and both sides are made even (H.264 needs that). A video is never enlarged: a size that is not smaller than the source keeps the source size (and says so).

## Audio handling

Audio is never dropped silently, and the tool does not suggest that Opus or FLAC in MP4 will play everywhere: many MP4 players, TVs and editors cannot play it.

| Input audio | Output | What happens |
|---|---|---|
| AAC or MP3 | MP4 | Copied unchanged. No warning. |
| Opus or Vorbis | WebM | Copied unchanged. No warning. |
| Opus, FLAC or other | MP4, browser can encode AAC | Re-encoded to **AAC**. A warning beside the Audio setting (before Compress) and in the result says so. |
| Opus, FLAC or other | MP4, no AAC encoder | **Blocked before processing**, with the reason. Choices: pick WebM (if the audio is Opus or Vorbis), **Keep the audio as it is, anyway** (explicit; shown with a compatibility warning), or Remove audio. Nothing is repackaged without the user choosing. |
| AAC, MP3, FLAC or other | WebM | Re-encoded to **Opus** if the browser can encode it. Otherwise blocked with the same choices. |
| Any | Remove audio | Removed because the user chose it, and labelled in the result. |
| None | Any | Nothing is added. |
| More than one audio track | Any | Only the main one is kept, and a note says so. |

The output's tracks are verified against this plan whatever the choice (for example "Keep anyway" is verified to contain Opus).

### Capability gate

The page is refused only when `VideoEncoder` or `VideoDecoder` is missing, because every path needs the video codecs. `AudioDecoder` and `AudioEncoder` are checked per path:

- Copying audio, videos without audio and removing audio need neither, so they work without them.
- Re-encoding audio needs `AudioDecoder` and an encoder for the target codec. If `AudioDecoder` is missing the plan error says "it has no AudioDecoder" and offers Remove audio, or a format that can keep the audio as it is.
- Audio that this browser cannot decode for another reason says so.

This is covered by unit tests and by an end-to-end test that deletes `AudioDecoder` and `AudioEncoder` in Chrome. It is a simulation, not a test in a real browser without them.

## Track verification

Finishing without an error is not treated as proof the file is whole (Phase A found runs that succeeded while a track was missing). So:

1. The input's tracks are inspected and the plan states exactly what the output must contain (video codec and size, audio codec or none).
2. The engine is configured to that plan, and if it reports that a main track would be discarded (other than by your choice) the job stops before encoding.
3. The finished file is **opened again** and compared with the plan: video present, right codec, right size; audio present with the right codec, or absent if none was expected; duration within 5% (at least 1 s) of the original; the video decodes.
4. Any mismatch is an error naming it ("the audio track is missing"), and the file is discarded, not offered.

## Output-size safeguard

After encoding, bytes are compared: smaller → **Compressed**; the same size or larger → **Original kept — not smaller**, the original file is returned untouched under its own name, no savings are claimed (`Saved 0 B (0%)`) and the note explains why. The result always shows original size, output size, bytes saved, percentage saved, the output resolution, the output format and codecs, how long it took, any warnings, and an original and a result player side by side.

## Progress, cancel, cleanup

- **Loading.** The engine (Mediabunny, about 195 kB gzip) is a separate chunk, fetched when the Video Compressor page opens; the rest of the site never downloads it.
- **Progress** is the engine's own figure (processed media time ÷ duration). While nothing is known it says "Working…". It is never invented.
- **Cancel** works during encoding: the engine is told to stop, nothing is produced, and the page is ready again straight away (about 350 ms in the 4K test).
- **Cleanup.** Every exit (success, error, cancel) disposes the input, drops the output buffer and releases the job lock. Result preview URLs are revoked by the shared workflow when the results are cleared.
- **One job at a time** across the page, so two encodes cannot compete for memory; a second attempt gets a clear message.

## Limits and known limitations

- **No batch.** One video at a time. Batch is deliberately not part of this release.
- **Bitrate only.** No CRF, no target-file-size mode, no multi-pass.
- **AAC encoding depends on the browser.** It is not available in the Linux Chrome used for testing, so there Opus or FLAC audio cannot go into MP4 unless the user explicitly keeps it as it is (with a warning) or removes it.
- **HEVC (H.265)** videos, common from phones, are refused where the browser cannot decode them, with a message. A browser that can decode HEVC (some Safari and hardware-enabled Chrome and Edge builds) may accept them; the tool only reports what the browser says.
- **Files over 1 GB are refused.** The finished video is held in memory until downloaded. The 1 GB limit is a cautious choice, **not a measured one**: the largest input tested was about 100 MB (a 20 s 4K clip). Phones and low-memory devices may fail well before that; the encoder, not Nexaris, is the limit.
- **Speed depends on the device.** In the test environment (2 CPU cores, no GPU, software encoding) a 20 s 4K clip took about 25 s to encode to 1080p, and a 30 s 1080p clip about 8 s to 720p. A device with hardware encoding may be faster; a weaker one slower. These are measurements, not targets.
- **Memory.** The JavaScript heap stayed at 3–6 MB in the tests (video data lives outside it). Total browser memory (Chrome RSS) rose by roughly 0.75 GB during the 4K job and stayed high afterwards; across 18 repeated jobs it drifted up by tens of MB. That is consistent with Chrome keeping memory for reuse, but the tests cannot tell that apart from a leak, and the tool makes no claim either way.
- **Rotation, variable frame rate, multiple video tracks, subtitles and chapters** were not specifically tested; subtitles and metadata are not carried over.
- **Browsers.** Tested in Chrome 153 only (see [testing.md](testing.md)). Firefox, Safari and mobile browsers were **not tested** and no support is claimed for them. The tool reports what the browser says it can do: if the video codecs are missing it says so, and if only audio codecs are missing only the audio re-encoding paths are blocked.

## Dependency and licence

- `mediabunny` **1.66.5**, licence **MPL-2.0**, no runtime dependencies (the npm manifest lists only type packages).
- MPL-2.0 is file-level copyleft: its notices must be kept and changes to Mediabunny's own files published; it does not affect Nexaris' own code. Mediabunny is bundled unmodified by Vite into one lazy chunk. The minifier removes the licence header from that chunk (an attempt to keep it with Vite's `legalComments` option had no effect), so the notice, the licence text and the link to the source are published at `/licenses/mediabunny.txt` (from `public/licenses/mediabunny.txt`), and the site footer links to it ("Open-source licences") on every page, so it is discoverable. The file alone would not be: it is the footer link, together with the file, that exposes the notice, and the footer is rendered by the site script, not static HTML, so it needs JavaScript; a unit test and an end-to-end test check the link and the published file in the production build. This is the project's reading of MPL-2.0 §3.2, not legal advice. Update that file when the version changes.
- No FFmpeg, no `@mediabunny/*` extension packages.

| | Raw | gzip | brotli |
|---|---|---|---|
| Mediabunny chunk (lazy) | 765 kB | 193 kB | 156 kB |
| `video-compressor` tool chunk (lazy) | 16.5 kB | 6.5 kB | 5.8 kB |
| Added to the initial `index` script (registry entry, icon, WebM check) | +2.2 kB | +0.8 kB | |

The 765 kB chunk makes Vite print a "chunks larger than 500 kB" notice at build time. It is expected: that chunk is only loaded on the Video Compressor page.

## Tests

`tests/video-presets.test.js`, `video-plan.test.js` and `video-compress.test.js` (Node, with a fake engine in `tests/helpers/fake-video-engine.js`) cover presets, sizes, capability detection, planning, track verification, the size safeguard, cancel, cleanup, progress, the job lock and repeated jobs. `tests/e2e/video-compressor.mjs` compresses real videos in Chrome and checks the downloaded files. `tests/e2e/video-stress.mjs` generates a 20 s 4K video in the browser and runs the stress test; run it alone with `npm run test:stress` (`STRESS_SECONDS` and `STRESS_REPEATS` change the size). The committed fixtures and how to regenerate them are in `tests/fixtures/video/README.md`. See [testing.md](testing.md).
