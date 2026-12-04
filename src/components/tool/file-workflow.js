// The standard workflow for tools that take files in and produce files out:
//
//   add files -> choose settings -> run -> preview and download results
//
// A tool supplies a config and a process() function; everything else (drop zone, validation,
// settings, progress, cancel, errors, previews, downloads) is shared and behaves the same everywhere.
//
//   export default createFileWorkflow({
//     accept: { extensions: ['png', 'jpg'], mimeTypes: ['image/png', 'image/jpeg'], label: 'PNG or JPG images' },
//     multiple: true,                     // default true
//     maxFileSize: null, maxFiles: null,  // no limit unless the tool has a technical reason (state it in `hint`)
//     reorderable: false,                 // show move up/down (merging, page order)
//     settings: [ ...fields (see settings-panel.js) ],
//     runLabel: 'Convert',
//     validateRun(files, settings) {},    // optional: return a message to block running, or ''
//     inspect(file) {},                   // optional: async, returns notes shown under the file once added: a string (a warning) or { text, kind: 'info'|'warning'|'error' }
//     compare: false,                     // before/after slider when one image goes in and one comes out
//     zipName: 'converted-images.zip',
//     summarize(outputs, failures) {},    // optional: the one-line summary above the results (default: count, total size)
//     showOriginals: false,               // show each original beside its result, and the lines in output.details
//     onSettingsChange(values, changedId, api) {},  // optional: react to a change; api = { getValues, setValues(patch), setOptions(id, options) }
//     onFilesChange(files, api) {},       // optional: react to the file list changing
//     async process(files, settings, { signal, onProgress }) {
//       // return [{ name, blob, notes?: [text] }, ...] or { outputs, failures }
//       // throw ToolError('...') for a problem the user should read; call throwIfAborted(signal) between steps
//     },
//   })
//
// The module's default export is `(ctx) => HTMLElement`; src/pages/tool.js calls it.

import { h } from '../../utils/dom.js'
import { downloadAsZip, downloadBlob } from '../../utils/download.js'
import { describeError } from '../../utils/errors.js'
import { checkFileContents, isLargeFile, validateFiles, describeAccept } from '../../utils/files.js'
import { describeSizeChange, formatBytes, pluralise, sizeSummary } from '../../utils/format.js'
import { createJob } from '../../utils/job.js'
import { createObjectUrlStore } from '../../utils/object-urls.js'
import { normaliseResult } from '../../utils/process.js'
import { sanitizeFilename } from '../../utils/filenames.js'
import { icon } from '../icons.js'
import { showToast } from '../toast.js'
import { confirmDialog } from './confirm-dialog.js'
import { createDropzone } from './dropzone.js'
import { createFileList } from './file-list.js'
import { createComparison, createOutputPreview } from './preview.js'
import { createSettingsPanel } from './settings-panel.js'

export function createFileWorkflow(config) {
  const {
    accept = {},
    multiple = true,
    maxFileSize = null,
    maxFiles = null,
    reorderable = false,
    settings: settingFields = [],
    runLabel = 'Process',
    validateRun = null,
    inspect = null,
    compare = false,
    zipName = 'nexaris-files.zip',
    hint = '',
    showOriginals = false,
    summarize = null,
    onSettingsChange = null,
    onFilesChange = null,
    process,
  } = config

  return function mount(ctx = {}) {
    const urls = createObjectUrlStore() // input thumbnails
    const resultUrls = createObjectUrlStore() // result previews
    const job = createJob()
    let files = []
    let results = null // { outputs, failures }
    let zipping = false
    let stale = false
    const fileNotes = new Map() // File -> [note]

    // ── Pieces ──────────────────────────────────────────────
    const rules = { accept, multiple, maxFileSize, maxFiles }
    const limitNote = [
      maxFileSize ? `Up to ${formatBytes(maxFileSize)} per file.` : '',
      multiple && maxFiles ? `Up to ${maxFiles} files at once.` : '',
      hint,
    ].filter(Boolean).join(' ')

    const dropzone = createDropzone({ accept, multiple, hint: limitNote, onFiles: addFiles })
    const fileList = createFileList({
      reorderable, urls,
      onRemove: (index) => {
        setFiles(files.filter((_, i) => i !== index), 'removed')
        // The button that was clicked is gone; keep keyboard focus in the list, or on the drop zone.
        const remaining = element.querySelectorAll('.file-item .icon-button[aria-label^="Remove"]')
        const target = remaining[Math.min(index, remaining.length - 1)] ?? element.querySelector('.dropzone button')
        target?.focus()
      },
      onMove: (index, direction) => {
        const next = files.slice()
        ;[next[index], next[index + direction]] = [next[index + direction], next[index]]
        setFiles(next, 'moved')
      },
    })
    const api = { getValues: () => panel.getValues(), setValues: (patch) => panel.setValues(patch), setOptions: (id, options) => panel.setOptions(id, options) }
    const panel = createSettingsPanel(settingFields, {
      onChange: (values, changedId) => {
        onSettingsChange?.(values, changedId, api)
        if (results && !stale) {
          stale = true
          renderResults()
        }
        updateRunState({ list: false })
      },
    })

    const alerts = h('div', { class: 'tool-alerts' })
    const largeNote = h('p', { class: 'tool-note', hidden: true }, icon('TriangleAlert', 16),
      ' Files this large may be slow to process and use a lot of memory in your browser.')
    const fileCount = h('p', { class: 'file-count', hidden: true })
    const clearButton = h('button', { type: 'button', class: 'button button-secondary button-small', hidden: true, onClick: onClearAll }, icon('Trash2', 16), 'Clear all')
    const announcer = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' })

    const runButton = h('button', { type: 'button', class: 'button button-primary button-large run-button', 'aria-disabled': 'true', onClick: run }, runLabel)
    const cancelButton = h('button', { type: 'button', class: 'button button-secondary button-large', hidden: true, onClick: onCancel }, 'Cancel')
    const hintText = h('p', { class: 'run-hint', id: `run-hint-${Math.random().toString(36).slice(2, 7)}` })
    runButton.setAttribute('aria-describedby', hintText.id)
    const progressBar = h('progress', { class: 'tool-progress', max: '1', 'aria-label': 'Processing progress' })
    const progressText = h('span', { class: 'progress-text', 'aria-hidden': 'true' })
    const progressRow = h('div', { class: 'progress-row', hidden: true }, progressBar, progressText)
    const results$ = h('section', { class: 'results', 'aria-labelledby': 'results-heading', hidden: true })

    const filesCard = h('section', { class: 'tool-card-panel', 'aria-labelledby': 'files-heading' },
      h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title', id: 'files-heading' }, multiple ? 'Your files' : 'Your file'), fileCount, clearButton),
      dropzone.element, largeNote, fileList.element)
    const settingsCard = h('div', { class: 'tool-card-panel' }, panel.element)

    const element = h('div', { class: 'file-workflow' },
      alerts,
      h('div', { class: 'workflow-grid' }, filesCard, settingsCard),
      h('div', { class: 'run-bar' }, h('div', { class: 'run-actions' }, runButton, cancelButton), progressRow, hintText),
      results$, announcer)

    // ── Behaviour ───────────────────────────────────────────
    const announce = (message) => { announcer.textContent = ''; setTimeout(() => { announcer.textContent = message }, 30) }

    function showAlerts(messages, { kind = 'error', title = '' } = {}) {
      alerts.replaceChildren()
      if (messages.length === 0) return
      const list = h('ul', {}, messages.map((m) => h('li', {}, m)))
      alerts.append(h('div', { class: `callout callout-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
        icon(kind === 'error' ? 'CircleAlert' : 'Info', 20),
        h('div', {}, title ? h('p', { class: 'callout-title' }, title) : null, list)))
    }

    function clearResults() {
      results = null
      stale = false
      resultUrls.revokeAll()
      results$.hidden = true
      results$.replaceChildren()
    }

    function problem() {
      if (files.length === 0) return multiple ? 'Add at least one file to continue.' : 'Add a file to continue.'
      if (!panel.isValid()) return 'Fix the highlighted settings to continue.'
      return validateRun?.(files, panel.getValues()) || ''
    }

    function updateRunState({ list = true } = {}) {
      const running = job.snapshot.state === 'running'
      const reason = running ? '' : problem()
      runButton.setAttribute('aria-disabled', String(running || Boolean(reason)))
      runButton.textContent = running ? 'Processing…' : runLabel
      cancelButton.hidden = !running
      hintText.textContent = running ? '' : reason
      hintText.hidden = running || !reason
      dropzone.setDisabled(running)
      panel.setDisabled(running)
      clearButton.disabled = running
      if (list) fileList.render(files, { disabled: running, notes: fileNotes })
      fileCount.hidden = files.length === 0
      fileCount.textContent = `${pluralise(files.length, 'file')} · ${formatBytes(files.reduce((t, f) => t + f.size, 0))}`
      clearButton.hidden = files.length < 2
      largeNote.hidden = !files.some(isLargeFile)
      progressRow.hidden = !running
    }

    function setFiles(next, reason) {
      files = next
      for (const known of fileNotes.keys()) if (!files.includes(known)) fileNotes.delete(known)
      clearResults()
      job.reset()
      updateRunState()
      onFilesChange?.(files, api)
      if (reason === 'removed') announce('File removed.')
    }

    async function addFiles(incoming) {
      if (job.snapshot.state === 'running') return
      const first = validateFiles(incoming, rules, files)
      const second = await checkFileContents(first.accepted, accept)
      const rejected = [...first.rejected, ...second.rejected]
      const accepted = second.accepted
      const next = multiple ? [...files, ...accepted] : accepted.length > 0 ? [accepted[0]] : files
      showAlerts(rejected.map((r) => r.message), {
        title: rejected.length === 1 ? 'One file was not added' : `${rejected.length} files were not added`,
      })
      if (accepted.length > 0) {
        setFiles(next)
        if (inspect) inspectAll(accepted)
        announce(`${pluralise(accepted.length, 'file')} added.`)
      }
    }
    // Declared with function hoisting: dropzone was created with `addFiles` above.

    // Tool-specific checks that need to read the file (for example "this GIF is animated").
    // They run after the files appear, so adding is never blocked, and a failing check is ignored.
    async function inspectAll(added) {
      await Promise.all(added.map(async (file) => {
        try {
          const found = await inspect(file)
          if (found?.length) fileNotes.set(file, found)
        } catch {
          // An inspection that fails must not get in the way of the file itself.
        }
      }))
      if (added.some((file) => fileNotes.has(file) && files.includes(file))) updateRunState()
    }

    async function onClearAll() {
      const ok = await confirmDialog({
        title: 'Remove all files?',
        message: `This removes all ${files.length} files from the list. Your original files on your device are not affected.`,
        confirmLabel: 'Remove all',
      })
      if (!ok) return
      showAlerts([])
      setFiles([])
      announce('All files removed.')
    }

    function onCancel() {
      if (!job.cancel()) return
      // Say so right away; the task may take a moment to notice its signal.
      announce('Processing cancelled.')
      showAlerts(['Processing was cancelled. No files were produced.'], { kind: 'info' })
    }

    async function run() {
      if (job.snapshot.state === 'running') return
      const reason = problem()
      if (reason) {
        panel.validate()
        hintText.hidden = false
        hintText.textContent = reason
        return
      }
      clearResults()
      showAlerts([])
      const snapshot = panel.getValues()
      const input = files.slice()
      announce('Processing started.')
      const outcome = await job.run(({ signal, onProgress }) => process(input, snapshot, { signal, onProgress }))
      updateRunState()

      if (outcome.status === 'cancelled') {
        // The cancel handler has already told the user.
      } else if (outcome.status === 'failed') {
        announce('Processing failed.')
        showAlerts([outcome.message], { title: 'Processing failed' })
      } else if (outcome.status === 'succeeded') {
        const { outputs, failures } = normaliseResult(outcome.value)
        if (outputs.length === 0) {
          announce('Processing failed.')
          showAlerts(failures.length ? failures.map((f) => `“${f.file.name}”: ${f.message}`) : [describeError()], { title: 'Nothing could be produced' })
        } else {
          results = { outputs, failures, sources: input }
          stale = false
          ctx.recordUse?.()
          renderResults()
          announce(`Done. ${pluralise(outputs.length, 'file')} ready to download.`)
          results$.querySelector('h2')?.focus()
        }
      }
    }

    // A result's status as text and an icon (never colour alone): { kind: 'success'|'info'|'warning', label }.
    function statusChip({ kind, label }) {
      const name = kind === 'success' ? 'CircleCheck' : kind === 'warning' ? 'TriangleAlert' : 'Info'
      return h('span', { class: `output-status status-${kind}` }, icon(name, 14), label)
    }

    // The original, shown beside its result. If the browser cannot show it, an icon stands in.
    function originalPreview(output) {
      const source = output.source
      if (source?.type?.startsWith('video/')) {
        return h('div', { class: 'output-preview output-original' },
          h('video', { class: 'preview-video', controls: true, preload: 'metadata', playsinline: true, src: `${resultUrls.create(source)}#t=0.1`, 'aria-label': `Original video ${source.name}` }))
      }
      if (!source || !source.type?.startsWith('image/')) return h('div', { class: 'output-preview output-original' }, icon('File', 36))
      const image = h('img', { class: 'preview-image', src: resultUrls.create(source), alt: `Original ${source.name}`, decoding: 'async' })
      const box = h('div', { class: 'output-preview output-original' }, image)
      image.addEventListener('error', () => box.replaceChildren(icon('File', 36)), { once: true })
      return box
    }

    function renderResults() {
      resultUrls.revokeAll()
      results$.replaceChildren()
      if (!results) { results$.hidden = true; return }
      const { outputs, failures } = results
      results$.hidden = false

      const total = outputs.reduce((sum, o) => sum + o.blob.size, 0)
      const single = outputs.length === 1 ? outputs[0] : null
      const change = single?.source ? describeSizeChange(single.source.size, single.blob.size) : ''
      const summary = summarize?.(outputs, failures) ?? `${pluralise(outputs.length, 'file')} ready · ${formatBytes(total)}${change ? ` · ${change}` : ''}`

      const parts = [
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title', id: 'results-heading', tabindex: '-1' }, outputs.length === 1 ? 'Your result' : 'Your results'),
          h('p', { class: 'results-summary' }, icon('CircleCheck', 18), summary)),
      ]
      if (stale) {
        parts.push(h('p', { class: 'callout callout-info stale-note', role: 'status' }, icon('Info', 20),
          'The settings have changed since this result was made. Run again to apply them.'))
      }
      if (failures.length > 0) {
        parts.push(h('div', { class: 'callout callout-error' }, icon('CircleAlert', 20),
          h('div', {}, h('p', { class: 'callout-title' }, `${pluralise(failures.length, 'file')} could not be processed`),
            h('ul', {}, failures.map((f) => h('li', {}, `“${f.file.name}”: ${f.message}`))))))
      }
      if (compare && single?.source && single.blob.type.startsWith('image/') && single.source.type.startsWith('image/')) {
        parts.push(createComparison({
          urls: resultUrls,
          before: { blob: single.source, label: `${single.source.name} (${formatBytes(single.source.size)})`, alt: `Original ${single.source.name}` },
          after: { blob: single.blob, label: `${single.name} (${formatBytes(single.blob.size)})`, alt: `Result ${single.name}` },
        }))
      }
      parts.push(h('ul', { class: 'output-list', 'aria-label': 'Results' }, outputs.map((output) =>
        h('li', { class: `output-item${showOriginals ? ' has-original' : ''}`, dataset: { outputName: output.name } },
          showOriginals
            ? h('div', { class: 'output-previews' },
                originalPreview(output), h('div', { class: 'output-preview' }, createOutputPreview(output, resultUrls)))
            : h('div', { class: 'output-preview' }, createOutputPreview(output, resultUrls)),
          h('div', { class: 'output-meta' },
            h('span', { class: 'output-name', title: output.name }, output.name),
            output.status ? statusChip(output.status) : null,
            h('span', { class: 'output-size' }, output.source ? sizeSummary(output.source.size, output.blob.size) : formatBytes(output.blob.size)),
            ...(output.details ?? []).map((line) => h('span', { class: 'output-detail' }, line)),
            ...(output.notes ?? []).map((note) => h('span', { class: 'output-note' }, icon('Info', 14), note))),
          h('button', { type: 'button', class: 'button button-secondary', onClick: () => downloadBlob(output.blob, output.name) },
            icon('Download', 18), 'Download', h('span', { class: 'sr-only' }, ` ${output.name}`))))))
      if (outputs.length > 1) {
        parts.push(h('div', { class: 'results-actions' },
          h('button', { type: 'button', class: 'button button-primary', 'aria-disabled': String(zipping), onClick: onZip },
            icon('Download', 18), zipping ? 'Preparing ZIP…' : `Download all as ZIP (${outputs.length})`)))
      }
      results$.append(...parts)
    }

    async function onZip() {
      if (zipping || !results) return
      zipping = true
      renderResults()
      try {
        await downloadAsZip(results.outputs, sanitizeFilename(zipName, 'nexaris-files.zip'))
      } catch (error) {
        showToast(describeError(error))
      } finally {
        zipping = false
        if (results) renderResults()
      }
    }

    // State changes (running, cancelled...) update the whole UI at once; progress ticks only update the bar.
    let lastState = job.snapshot.state
    job.subscribe((state) => {
      if (state.state !== lastState) {
        lastState = state.state
        updateRunState()
      }
      if (state.state !== 'running') return
      if (state.progress === null) {
        progressBar.removeAttribute('value')
        progressText.textContent = 'Working…'
      } else {
        progressBar.value = state.progress
        progressText.textContent = `${Math.round(state.progress * 100)}%`
      }
    })

    updateRunState()
    return element
  }
}

export { describeAccept }
