# Testing

## Unit tests

```bash
npm test
```

Runs `tests/*.test.js` with Node's built-in runner (no extra dependencies): registry integrity, page resolution, search ranking, and favourites/recents storage (including corrupt data and blocked storage).

## Browser tests

```bash
npm run test:e2e
```

This builds the site, then runs four scripts in headless Chrome against `dist/`:

- `tests/e2e/run.mjs` checks the real site as built.
- `tests/e2e/fixture.mjs` builds a throwaway copy in the OS temp folder with one tool marked available, to test what is invisible while every tool is "coming soon" (tool-page generation, canonical and sitemap output, links, "Recently used"). Your working tree is never modified.

- `tests/e2e/foundation.mjs` builds a throwaway copy with two test-only tools added and drives the real tool page and file workflow (see below). The test tools never exist in the real site.

- `tests/e2e/image-converter.mjs` drives the real Image Converter on the production build: it converts real images, reads back the downloaded files and decodes them with the browser (format, size, pixels, transparency), and checks that no request leaves the site.

All use a small static server (`tests/e2e/harness.mjs`) that behaves like production hosting: directory index files, trailing-slash redirects, and a real 404 status with `404.html`.

### Requirements

- Google Chrome installed. The tests use `playwright-core` (no browser download). To use another Chrome or Chromium, set `CHROME_PATH=/path/to/chrome`.
- Dev dependencies only: `playwright-core` and `axe-core`.
- Optional: `SHOTS_DIR=./shots npm run test:e2e` saves full-page screenshots of every page, viewport and colour scheme.

### What `run.mjs` covers

- Every page (`/`, `/convert/`, `/edit/`, `/create/`, `/favourites/`) at 375, 768 and 1280 px, in light and dark mode: HTTP 200, exactly one `h1`, no horizontal overflow, no console errors, correct title, and zero axe-core accessibility violations.
- Homepage heading: accessible name is "Nexaris: Create. Convert. Simplify."; the visible text is the tagline.
- Navigation on desktop and mobile, the mobile menu (open, Escape, focus return), and unknown URLs returning a real 404 page.
- Search: combobox semantics, ranking, arrow keys, Enter, Escape, outside click, the `/` shortcut, no-match message, hostile input staying inert, and a visible "Coming soon" badge on unfinished results.
- Favourites: toggling by mouse and keyboard, persistence, order, cross-tab updates, empty state, focus after removal, corrupt or unknown stored data, and visible "Coming soon" status on favourited unfinished tools.
- Keyboard: skip link, and a visible focus indicator on every tab stop.
- A 320 px wide screen with reduced motion.

### What `foundation.mjs` covers

Static HTML for a tool page; page shell (breadcrumb, header highlight, favourite, help, FAQ); drop zone (browse, synthetic drag and drop, drop outside the zone, keyboard file picker); validation messages (type, empty, size, content, duplicate, count, single-file replace); settings (conditional fields, inline errors, blocked run); run, results, individual downloads (name and bytes), ZIP download (read back and checked with `unzip -t`), before/after slider by keyboard, previews, partial and total failures, generic error text, progress, cancel, locked controls, double-run guard, stale results, recents recorded only on success, reorder, confirm dialog, large-file note, responsive layout at 320/375/768/1280 px and axe in light and dark.

### Shared test helpers

- `tests/helpers/fake-image-env.js`: `fakeEnv()`, a pretend browser for the image pipeline (records calls, hooks for aborting mid-way), plus `file`, `caps`, `sniffBlob`, `readsOf`. Use it for any test of decoding, encoding or a tool built on the pipeline.
- `tests/helpers/pixels.js`: `fromPixels`, `rowsOf`, `whole`, `noise` for building RGBA data.
- `tests/helpers/png.js`, `png-decode.js`, `gif-reader.js`, `zip-reader.js`: make and read real files. `png-decode.js` is an independent PNG decoder (node:zlib) used to prove our PNG writer is exact.
- `tests/e2e/image-kit.mjs`: `createImageKit()` for browser tests of image tools (make images with the browser, decode results, open a tool, add files, convert, download, axe).
- `tests/helpers/fake-video-engine.js`: `createFakeEngine()` and `fakeVideoFile()`, a pretend Mediabunny for Node (a "video" is JSON describing its tracks). Used for the planning, track-check, size-safeguard, cancel and cleanup tests; real encoding is only covered by the browser tests.
- `tests/e2e/video-kit.mjs`: a local server for the built site plus an in-browser sample generator (`generateSample`), and `sniffCodecs` / `probePlayback` for checking a downloaded video independently of the app.
- `tests/fixtures/video/`: small synthetic video clips, with the commands that made them in its README.
- Paths in tests use `fileURLToPath`, never `URL.pathname` (guarded by `tests/e2e-paths.test.js`), so the suite runs on Windows.

### What the video tests cover

`tests/video-*.test.js` (Node, fake engine): presets and bitrate, resolution options and output dimensions, capability detection, planning (HEVC, AAC into WebM, removing audio, extra tracks, low-bitrate sources, custom bitrate), track verification, the larger and equal-size safeguards, cancel, cleanup, progress, the one-job lock, repeated jobs, per-file failures.

`tests/e2e/design-foundations.mjs` (Chrome): the head (boot script first, font preloads, metas, favicon); fonts load from this site only and the home page script budget holds; System is the default and follows the OS live; Light, Dark and System persist, override the OS and sync across tabs; the saved theme applies before the app script runs; blocked storage; keyboard use and focus ring; the licences page (every licence text readable and identical to its file, static links without JavaScript); axe including colour contrast in Light, Dark and System on every page kind at desktop and mobile, plus a tool with a file, a result and a validation message; no horizontal scroll and the toggle inside the viewport from 320 px.

`tests/e2e/shell.mjs` (Chrome): the header at desktop, tablet and mobile widths (no horizontal overflow from 320 px, usable search, 44px menu button); nav labels, destinations and the current-page cue; the mobile menu in both themes (open and closed, Escape and focus return, close after navigation, outside click, search focus, resize to desktop, 44px targets, theme change from the menu); global search by mouse and keyboard, with results as real links (middle-click, Ctrl-click, no nested interactive elements; name, keyword, case, empty and no-results states, Escape, `/`, Enter, click); the footer links and absence of counts and contact details; skip link, landmarks and focus; axe in Light and Dark at three widths, with the menu open and with results open; System theme; reduced motion; no external requests.

`tests/e2e/home.mjs` (Chrome): homepage content built from the registry (featured working tools with their formats, more tools, coming soon, category routes, View all), the single hero search, section order, favourites and recent strips appearing only when populated, no catalogue counts in the visible text or the static fallback, no fabricated statistics or marketing words, the compact headline, first-screen checks (search and a tool visible), layout and no overflow from 320 to 1920 px, 44px targets, the Obsidian/Lilac Mist identity and no Pear or Coral, axe in Dark, Light and System at three widths (also with search results open), fonts, reduced motion, keyboard order and focus, no external requests.

`tests/e2e/video-compressor.mjs` (Chrome, real videos): the engine is not in the home page's scripts; settings; inspection; size choices; format following the input; MP4 to MP4 with AAC copied; presets get smaller from Light to Strong; 360p really is 640×360; custom bitrate; removing audio; MP4 to WebM (Opus) and WebM to MP4; HEVC refusal (skipped, with a note, in a browser that can decode HEVC); truncated, text and image files; a forced larger result keeps the original; cancel while a 1080p job is running, then compress again; downloads checked by container, codecs and playback; mobile and desktop layout; axe in light and dark.

`tests/e2e/video-stress.mjs` (Chrome): a 20 s 3840×2160 sample is generated in the browser; the tool compresses it to 1080p and the download is checked (plays, 1920×1080, about 20 s, audio); the job is started again and cancelled part way; it is compressed again after the cancel; then 12 repeated 720p jobs and 6 repeated 1080p jobs record JS heap (after garbage collection) and Chrome RSS (Linux and macOS only) after every run. It fails if outputs are invalid, cancel is slow, or the JS heap keeps growing; it only prints RSS. Run it alone with `npm run test:stress`. It takes about 3 minutes on a 2-core machine without a GPU.

Browsers: the browser tests run in Chrome only. Firefox and Safari are **untested** for the Video Compressor.

### Baseline

Recorded 2026-12-03 on Chrome 153 (Linux, 2 cores, no GPU), Node 22, for the Video Compressor branch:

| Suite | Result |
|---|---|
| Unit tests | 409 passed, 0 failed on Linux. On Windows one test (`tests/zip.test.js`, the `unzip` check) is skipped because the `unzip` tool is not installed there. |
| Browser tests (`run.mjs`) | 281 passed, 0 failed |
| Fixture tests (`fixture.mjs`) | 13 passed, 0 failed |
| Foundation tests (`foundation.mjs`) | 191 passed, 0 failed |
| Image Converter tests (`image-converter.mjs`) | 138 passed, 0 failed |
| Image Resizer tests (`image-resizer.mjs`) | 91 passed, 0 failed |
| Image Compressor tests (`image-compressor.mjs`) | 114 passed, 0 failed |
| Video Compressor tests (`video-compressor.mjs`) | 98 passed, 0 failed |
| Design foundations tests (`design-foundations.mjs`) | 151 passed, 0 failed |
| Home tests (`home.mjs`) | 118 passed, 0 failed |
| Shell tests (`shell.mjs`) | 117 passed, 0 failed |
| Video stress test (`video-stress.mjs`) | 18 passed, 0 failed |

The Chrome used here cannot encode AVIF, so AVIF output is covered by unit tests with a fake encoder, and the browser test checks that the option is correctly not offered. In a browser that can encode AVIF the same test converts to AVIF and decodes the result.

Exact counts will change as pages and tools are added; what matters is that the failure count stays at zero.
