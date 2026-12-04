# Tool foundation

Every tool shares one page shell and, for tools that take files in and produce files out, one workflow. A tool is a small config plus a processing function; the shared code does the rest.

## Layers

1. **Tool page shell** (`src/components/tool-page.js`, `src/pages/tool.js`): breadcrumb, title, description, privacy note, favourite button, workspace, and help (steps, FAQ, notes) from the registry. The tool's code is loaded lazily from `src/tools/<category>/<id>.js` (`src/tools/modules.js` + `src/tools/loader.js`), so each tool is its own chunk.
2. **File workflow** (`src/components/tool/file-workflow.js`) for the 12 file-based tools: drop zone, validation, file list, settings, run, progress, cancel, results, previews, downloads.
3. **Reusable pieces** (`src/components/tool/`): `dropzone`, `file-list`, `settings-panel`, `preview` (output previews and the before/after comparison; if the browser cannot display the original, only the result is shown with a note), `file-list` (thumbnails fall back to a file icon when an image cannot be displayed), `confirm-dialog`. The Create tools (QR, gradient, palette) can use the shell and the settings panel without the file workflow.
4. **Pure utilities** (`src/utils/`, unit tested): `files` (validation and content sniffing), `filenames`, `format`, `zip`, `job` (run state machine), `process`, `errors`, `download`, `object-urls`.

## Adding a tool

1. In `src/tools/registry.js`, set `status: 'available'` and add `help: { steps: [...], faq?: [...], notes?: [...] }`. A unit test fails if an available tool has no steps. Set `privacy` only if the tool sends data anywhere, and say exactly what and why.
2. Put processing logic in `src/lib/<domain>/` (pure functions, unit tested) and the tool UI in `src/tools/<category>/<id>.js`:

```js
import { createFileWorkflow } from '../../components/tool/file-workflow.js'
import { ToolError } from '../../utils/errors.js'
import { processEach } from '../../utils/process.js'

export default createFileWorkflow({
  accept: { extensions: ['png', 'jpg'], mimeTypes: ['image/png', 'image/jpeg'], label: 'PNG or JPG images' },
  settings: [{ id: 'quality', type: 'range', label: 'Quality', min: 1, max: 100, default: 80 }],
  runLabel: 'Compress',
  compare: true,
  async process(files, settings, { signal, onProgress }) {
    return processEach(files, async (file) => ({ name: '…', blob: await compress(file, settings) }), { signal, onProgress })
  },
})
```

Optional extras: `inspect(file)` (async, returns notes shown under a file as soon as it is added. A plain string is an amber warning, e.g. "this GIF is animated"; `{ text, kind }` with `kind` of `'info'` (neutral, for detected properties), `'warning'` or `'error'` (the existing error styling, for a file that cannot be processed) is also accepted), `notes: [text]` on any output (shown under the result), and a settings field `help` that can be a function of the current values. A tool's module may also export an `async` mount function when it must detect browser capabilities before building its settings (the Image Converter and Image Resizer do). Also optional: `summarize(outputs, failures)` (the line above the results), an output's `status: { kind: 'success'|'info'|'warning', label }` (shown as text with an icon, as the Image Compressor does), `showOriginals` (show each original beside its result, with `output.details` lines), `onSettingsChange(values, changedId, api)` and `onFilesChange(files, api)`, where `api` is `{ getValues, setValues(patch), setOptions(id, options) }`, for settings that depend on each other or on the files (the Resizer's aspect lock; the Video Compressor uses `setOptions` to offer only sizes smaller than the video). Results with `video/*` blobs are previewed with a video player, and with `showOriginals` the original video is shown beside the result.

Throw `ToolError('message')` for problems the user should read; any other error shows a generic message so internals never reach the page. Call `throwIfAborted(signal)` between long steps so Cancel works. Report progress only when you really know it.

Non-file tools export `default (ctx) => HTMLElement` and call `ctx.recordUse()` after a successful use.

## Behaviour decisions

- **No default limits.** Size or count caps are set per tool only for a real technical reason, and are stated in the drop zone. Files of 100 MB or more get a non-blocking "may be slow" note.
- **Validation** checks extension or MIME type, rejects empty files and duplicates, and sniffs the first bytes: a file is rejected by content only when it is positively identified as a different known type than the tool accepts (a PDF renamed `.png`). Unrecognised content is allowed through and the tool must handle files it cannot decode.
- **Single-file tools** use the first file and replace the previous one.
- **Processing** is honest: progress is shown only when the tool reports it, otherwise an indeterminate bar. Controls are locked while running, a second run cannot start, Cancel takes effect immediately and a cancelled run never shows late results.
- **Results** are cleared when the file list changes and marked out of date when settings change. A tool is added to "Recently used" only after a successful run.
- **Downloads** use sanitised, sensible names. Several outputs can be downloaded together as a ZIP built in the browser (stored, no compression, no ZIP64: at most 65,535 files and under 4 GiB).
- **Privacy**: everything runs in the browser. The shell shows "not uploaded to a server" by default; a tool that ever sends data must override this.

## Known limitations

- PDF results are shown as a document card with an "Open in a new tab" link, not an embedded viewer.
- Dropping a folder is not supported.
- Download behaviour on Safari and iOS was not tested.
- There is no real tool yet, so the foundation is exercised by test-only tools (see `docs/testing.md`).
