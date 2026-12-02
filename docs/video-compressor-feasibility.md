# Video Compressor — Feasibility Study (Phase A)

Status: **investigation only.** No production code, dependencies or tool registry entries were changed. All spike code lived outside the repository.

## Verdict

**GO — with WebCodecs driven through Mediabunny (MPL-2.0), for MP4 and WebM, in Chromium-class browsers first.**

FFmpeg.wasm is **not recommended** as the primary engine (GPL x264 core, 32 MB wasm, ~6× slower in the same test, multithreaded build needs cross-origin isolation and did not run in the spike). It remains a possible opt-in fallback only if a later phase needs codecs WebCodecs cannot provide.

Conditions attached to the GO:

1. Compression is **bitrate-driven** (WebCodecs has no CRF). Presets must map to bits-per-pixel and a larger-than-original safeguard is mandatory (measured below: it triggers).
2. A conversion that **silently drops a track** must be treated as a failure or an explicit warning, never as success (measured below: HEVC input and AAC re-encode both "succeed" with a track discarded).
3. Audio is **copied, not re-encoded**, wherever possible; AAC cannot be encoded in the test browser. Opus is encodable (WebM).
4. Firefox and Safari were **not tested** (not available in the sandbox). Support there is documented from vendor data, not measured.

## Approaches investigated

| # | Approach | Outcome |
|---|---|---|
| 1 | **WebCodecs + Mediabunny** | Recommended. Works, fast, tiny, streaming. |
| 2 | **FFmpeg.wasm** (`@ffmpeg/ffmpeg` 0.12.15, core 0.12.10, single-thread) | Works, but slow and large; GPL. |
| 3 | FFmpeg.wasm multithread (`core-mt`) | Needs `SharedArrayBuffer` → COOP/COEP. With isolation enabled it still failed (`function signature mismatch`) in this setup. Not pursued. |
| 4 | Raw WebCodecs + mp4-muxer / webm-muxer (MIT) | Viable but means writing demuxing, timestamps, audio handling ourselves. Mediabunny already does this. |
| 5 | `MediaRecorder` + `<video>`/`captureStream` | Real-time only (a 30 min video takes 30 min), no bitrate precision, no audio/video sync guarantees. Rejected. |
| 6 | Server-side transcoding | Violates the privacy requirement (videos must not be uploaded). Rejected. |

## Comparison

| Criterion | WebCodecs + Mediabunny | FFmpeg.wasm (single-thread) |
|---|---|---|
| Quality / formats | H.264, VP8, VP9, AV1 encode (software in test env; hardware where the browser offers it). MP4 + WebM in/out. No HEVC decode in test browser. Bitrate control only. | Broad format set, real CRF quality control. libx264 in the stock core. |
| Browser compatibility | Chrome/Edge 94+, Firefox 130+ desktop, Safari 16.4+ (audio encode only Safari 26+). Codec availability varies per browser/OS. | Any browser with WebAssembly (single-thread). iOS Safari memory crashes reported at roughly 400–800 MB. |
| Download / bundle | ~140 kB gzip JS (110 kB brotli), measured, lazy chunk. No wasm. | JS wrapper ~4 kB + **wasm 32.2 MB raw / 10.2 MB gzip / 8.4 MB brotli**. |
| Memory | Frames streamed, JS heap peak 14–112 MB. Output is buffered in memory (BufferTarget). Chrome RSS grew ~0.2–0.85 GB while encoding. | Whole input copied into the wasm FS and output held there; RSS +0.2 GB on a 20 MB input, scales with file size; 2 GB wasm ceiling. |
| Performance | 30 s 1080p → 720p: **8.5 s** (H.264), 11.4 s (VP9). 20 s 4K (100 MB) → 1080p: 24.5 s. Software encode on 2 vCPU, no GPU = conservative. | Same 30 s clip: **51 s** (libx264 veryfast, single thread). |
| Cancellation | `conversion.cancel()` returned in 1 ms; encode stopped at 2.0 s with `ConversionCanceledError`. | `terminate()` works (stopped at 3.0 s) but kills the whole worker; engine must be reloaded. |
| Progress | 722–1442 monotonic callbacks per run, 0→1, derived from processed media time. Reliable. | Parsed from ffmpeg logs; 96 callbacks for a 30 s clip, usable but coarser. |
| Licensing | Mediabunny **MPL-2.0** (file-level copyleft; keep notices, publish modifications to Mediabunny files only). Zero dependencies. | wrapper MIT; **core is GPL-2.0-or-later** (x264). Shipping it in a site is a licensing decision, not a technicality. |
| Vercel | Static JS chunk, nothing special. | `.wasm` is served as `application/wasm` by default; 10 MB per download. `core-mt` additionally needs COOP/COEP headers via a new `vercel.json`. |
| Maintenance | Actively maintained, single small API. | Large upstream, core builds lag, mt build fragile. |

## Recommended architecture (for Phase B, after review)

- New isolated module tree `src/lib/video/` (capability detection, presets, conversion wrapper). It must not import from `src/lib/image/`.
- Tool module `src/tools/<category>/video-compressor.js`, lazy chunk; `mediabunny` is imported dynamically so the initial bundle is unchanged.
- One conversion at a time (reuse `createJob`; reject/queue a second heavy job). `AbortSignal` → `conversion.cancel()`.
- Pipeline: `Input(BlobSource(file))` → `Output(Mp4OutputFormat | WebMOutputFormat, BufferTarget)` → `Conversion.init` → check `isValid` and `discardedTracks` → `execute()`.
- Presets map to bitrate from bits-per-pixel × output pixels × fps, capped so output cannot exceed a sensible fraction of the source bitrate. Larger-than-original output keeps the original and says so.
- Before accepting, validate the result: non-empty, correct container, track counts match what was promised, and (in tests) the file decodes.
- Restrict demuxers to MP4/WebM (`MP4`, `WEBM`) instead of `ALL_FORMATS` (140 kB vs 181 kB gzip).
- Capability probe (`VideoEncoder.isConfigSupported` / Mediabunny `canEncodeVideo`) decides which output codecs and formats the UI offers; unsupported choices are hidden or disabled with an explanation, never swapped silently.
- Batch: feasible sequentially (the engine is per-conversion, cancel is clean, memory returns), but each result sits in memory until downloaded, so a ZIP of many large videos is the risk. Decide after review; single-file is the safe baseline.

## Dependency and licensing assessment

| Package | Licence | Size | Verdict |
|---|---|---|---|
| `mediabunny` 1.66.5 | MPL-2.0 | 6.3 MB unpacked; **~140 kB gzip** for the used API | Accept. Keep licence file/headers; MPL is file-level so it does not affect Nexaris' own licence. |
| `@mediabunny/aac-encoder` | MPL-2.0 | libavcodec-based wasm | **Not needed.** Would add a wasm payload just to encode AAC; copying AAC is enough. Revisit only if AAC re-encode becomes a requirement. |
| `@ffmpeg/ffmpeg` | MIT | ~4 kB | Not adopted. |
| `@ffmpeg/core` / `core-mt` | **GPL-2.0-or-later** | 32.2 MB wasm | Not adopted. |

Nexaris currently has no `vercel.json`; none is required for the recommended path.

## Expected download size

- Recommended: one lazy JS chunk, ≈140 kB gzip / 110 kB brotli, fetched only when the tool opens. No wasm.
- FFmpeg.wasm alternative: ≈10.2 MB gzip / 8.4 MB brotli (the wasm is only compressed if the host compresses it; Vercel does for text/wasm types).

## Proof-of-concept results

Environment: HeadlessChrome 153 on Linux, **2 vCPU, 8 GB, no GPU** (software codecs). Numbers are a conservative lower bound for a real desktop. Outputs were verified three ways: Mediabunny `isValid`, `ffprobe`, and an in-page `<video>` check (metadata plus a non-blank decoded frame).

Browser codec matrix (Chrome 153): encode H.264, VP8, VP9, AV1 yes; HEVC no. Decode h264, vp8, vp9, av1 yes; HEVC no. Audio: AAC encode **no**, AAC/MP3 decode yes, Opus encode and decode yes.

| Scenario | Input | Output | Time | Result |
|---|---|---|---|---|
| 1080p H.264 → 720p H.264 MP4, AAC copied | 20.09 MB, 30 s | 4.86 MB (−76%) | 8.5 s | Valid, playable, 722 monotonic progress events, JS heap 31 MB |
| 1080p → 720p VP9 + Opus WebM | 20.09 MB | 4.64 MB | 11.4 s | Valid; audio transcoded AAC→Opus |
| VP9/Opus WebM → H.264 MP4 | 7.32 MB, 30 s | 3.91 MB | 3.1 s | Valid |
| 360p, original resolution, 1.5 Mbps target | 5.51 MB, 60 s | **8.76 MB (larger)** | 2.0 s | Valid but bigger → safeguard needed |
| 360p → 240p, 250 kbps | 5.51 MB | 1.98 MB (−64%) | 2.5 s | Valid |
| No audio track | 1.36 MB | 0.80 MB | 0.6 s | Valid |
| 4K → 1080p, 4 Mbps | 100.77 MB, 20 s | 10.29 MB (−90%) | 24.5 s | Valid; heap 112 MB, RSS +0.85 GB |
| HEVC input | 1.60 MB | 0.32 MB | 0.02 s | **`isValid` true but video track discarded** (`undecodable_source_codec`); output is audio only |
| AAC re-encode requested | 20.09 MB | 4.35 MB | 8.9 s | **Audio discarded** (`no_encodable_target_codec`); video only |
| Truncated MP4 | 1.5 MB | — | — | Clean error: `No "moov" box found` |
| Random bytes / text file with `.mp4` name | — | — | — | Clean error: `UnsupportedInputFormatError` |
| Cancel after 2 s | 20.09 MB | none | stopped at 2.0 s | `ConversionCanceledError`, cancel() returned in 1 ms, no output produced |
| **FFmpeg.wasm** 1080p → 720p, libx264 veryfast CRF 28, single thread | 20.09 MB | 3.07 MB | **51 s** (+2.3 s engine load) | Valid; progress from logs; engine terminated after |
| FFmpeg.wasm cancel at 3 s | 20.09 MB | none | terminate at 3.0 s | Worked; engine unusable afterwards |
| FFmpeg.wasm `core-mt`, not isolated | — | — | — | `SharedArrayBuffer is not defined`, as expected |
| FFmpeg.wasm `core-mt`, COOP/COEP on | — | — | — | Loaded, then `function signature mismatch` at exec; not resolved |

Observations:

- The achieved bitrate is below the requested one on easy content (1.16 Mbps vs 1.5 Mbps target). Bitrate is a ceiling hint, not a guarantee, so the UI must report the **measured** result, never the target.
- Chrome's total RSS stayed elevated after a run in this headless setup (e.g. 1.46 GB peak, 1.43 GB after) while the JS heap was small. I could not separate held memory from Chrome's allocator behaviour. Phase B must verify that repeated jobs do not grow without bound.
- FFmpeg's smaller output (3.07 MB vs 4.86 MB) reflects CRF quality targeting, not a stronger encoder: the Mediabunny run was given a bitrate that was higher than this content needed. Visual quality was not compared; this study makes no quality claim either way.
- Progress for Mediabunny is based on processed media time; I only checked that it is monotonic and ends at 1, not how closely it tracks wall-clock time.

## Browser compatibility

| Browser | Status |
|---|---|
| Chrome / Edge desktop | **Tested** (Chrome 153 headless). Full path works. |
| Firefox 130+ desktop | **Not tested.** VideoEncoder shipped in 130; codec availability (notably H.264 encode) varies by platform. Capability detection will decide. |
| Safari 16.4+ | **Not tested.** WebCodecs video present; AudioEncoder only from 26.0. Audio copy still works. |
| Mobile | **Not tested.** Chrome Android has WebCodecs; iOS memory limits make large files risky. |

Where WebCodecs is missing the tool must show a clear "your browser cannot do this" state. There is no silent fallback to FFmpeg in the recommended design.

## Performance and memory risks

- Software encoding speed depends heavily on the device; hardware encode is not guaranteed and was not tested here.
- Output is held in memory until download. A multi-gigabyte result may exhaust memory; Phase B should set a documented input size limit (suggest a warning above 500 MB, refuse above a value to be validated on real devices).
- 4K sources are practical (24.5 s for 20 s of 4K), but memory use scales with resolution; the UI should warn on very large inputs.
- Each `VideoFrame` must be closed; Mediabunny handles this internally. Any custom frame processing would need explicit care.
- Long videos on weak devices can take long; progress and cancel are therefore required, and both were demonstrated to work.

## Vercel deployment requirements

- Recommended path: **none.** Static lazy JS chunk.
- `.wasm` is served with `application/wasm` by Vercel by default (not verified against a live deployment in this study because the recommended path ships no wasm).
- FFmpeg multithread path only: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` via a new `vercel.json`. This would apply site-wide to enable `SharedArrayBuffer` and can break embedded third-party resources. A further reason not to adopt it.

## Known limitations

1. No CRF/quality-targeted encoding; bitrate only.
2. No HEVC (H.265) input or output in the test browser. Phones that record HEVC by default will hit this and must get an explicit "unsupported codec" message, not a degraded result.
3. AAC cannot be encoded in the test browser; MP4 output uses copied AAC audio or none. Opus is available for WebM. Converting AAC audio into WebM re-encodes to Opus.
4. Firefox, Safari and mobile are untested.
5. No target-file-size mode without multi-pass logic; a rough bitrate-from-size estimate is possible but imprecise.
6. In-memory output buffer limits the largest practical file.
7. Test machine had no GPU, so hardware-encoder behaviour is unmeasured.

## Repository notes found during inspection

- `tests/registry.test.js` asserts 15 tools and a 5/7/3 category split, and the e2e suite checks category counts. Adding the Video Compressor will legitimately change those expectations.
- `createOutputPreview` and `createComparison` have no video branch, and `sniffBytes` has MP4 brands but no WebM signature. Phase B must add these, in video-specific code, without changing the image pipeline.
- Two generated `.patch` files are tracked in the repository root (`nexaris-rebrand.patch`, `nexaris-tool-foundation.patch`). They are unrelated to this work and untouched.

## Decision requested

Approve **GO with WebCodecs + Mediabunny** so Phase B can start on a new `video-compressor` branch from the latest `main`, or redirect. Phase B has **not** been started.
