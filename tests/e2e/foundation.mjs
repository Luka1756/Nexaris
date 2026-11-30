// Browser tests for the shared tool foundation (tool page shell + file workflow).
//
// While every real tool is "coming soon" there is nothing to drive, so this builds a throwaway
// copy of the project in the OS temp folder with two TEST-ONLY tools added (see below), then
// exercises the real UI in Chrome. Your working tree is never modified, and the test tools are
// never part of the real site.
//
//   foundation-test    edit category, multiple files, reorderable, settings, compare, ZIP
//   foundation-single  convert category, one file only, no settings

import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { VIEWPORTS, axeSource, buildFixture, createRecorder, launchBrowser, newPage, serveStatic } from './harness.mjs'
import { makePng, pngSize } from '../helpers/png.js'
import { readZip } from '../helpers/zip-reader.js'

const MAIN_TOOL = `
import { createFileWorkflow } from '../../components/tool/file-workflow.js'
import { ToolError } from '../../utils/errors.js'
import { outputName } from '../../utils/filenames.js'
import { processEach } from '../../utils/process.js'

const delay = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')) })
})

function silentWav() {
  const bytes = new Uint8Array(44 + 800)
  const view = new DataView(bytes.buffer)
  const text = (at, s) => [...s].forEach((c, i) => { bytes[at + i] = c.charCodeAt(0) })
  text(0, 'RIFF'); view.setUint32(4, 36 + 800, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true)
  text(36, 'data'); view.setUint32(40, 800, true)
  return new Blob([bytes], { type: 'audio/wav' })
}

export default createFileWorkflow({
  accept: { extensions: ['png', 'jpg', 'jpeg', 'txt'], mimeTypes: ['image/png', 'image/jpeg', 'text/plain'], label: 'PNG, JPG or TXT files' },
  reorderable: true,
  maxFiles: 6,
  maxFileSize: 5 * 1024 * 1024,
  hint: 'Test tool limits: 6 files, 5 MB each.',
  settings: [
    { id: 'format', type: 'select', label: 'Output format', options: [{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPG' }], default: 'png' },
    { id: 'quality', type: 'range', label: 'Quality', min: 1, max: 100, default: 80, format: (v) => v + '%', showWhen: (v) => v.format === 'jpeg' },
    { id: 'width', type: 'number', label: 'Width (px)', min: 1, max: 200, integer: true, required: true, default: 50 },
    { id: 'suffix', type: 'text', label: 'Name suffix', default: '-out', help: (v) => (v.suffix ? 'Names will end with ' + v.suffix : '') },
    { id: 'slow', type: 'checkbox', label: 'Slow mode (test only)', default: false },
  ],
  runLabel: 'Convert',
  compare: true,
  zipName: 'test-output.zip',
  inspect: async (file) => (file.name.includes('warn') ? ['Heads up: test warning.'] : []),
  async process(files, settings, { signal, onProgress }) {
    if (settings.suffix === 'FAIL') throw new ToolError('The suffix FAIL is not allowed.')
    return processEach(files, async (file, { onProgress: report }) => {
      if (file.name.includes('bad')) throw new ToolError('This file is not valid.')
      if (file.name.includes('crash')) throw new Error('internal secret detail')
      if (settings.slow) for (let i = 1; i <= 5; i++) { await delay(250, signal); report(i / 5) }
      if (file.name.includes('undisplayable')) {
        // Claims to be an image but the browser cannot show it; the result is a real, small PNG.
        const small = document.createElement('canvas')
        small.width = 12
        small.height = 6
        small.getContext('2d').fillRect(0, 0, 12, 6)
        const made = await new Promise((resolve) => small.toBlob(resolve, 'image/png'))
        return { name: outputName(file.name, { extension: 'png', suffix: settings.suffix }), blob: made }
      }
      if (file.type.startsWith('image/')) {
        const bitmap = await createImageBitmap(file)
        const canvas = document.createElement('canvas')
        canvas.width = settings.width
        canvas.height = Math.max(1, Math.round((bitmap.height / bitmap.width) * settings.width))
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const mime = settings.format === 'jpeg' ? 'image/jpeg' : 'image/png'
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, settings.quality / 100))
        return { name: outputName(file.name, { extension: settings.format === 'jpeg' ? 'jpg' : 'png', suffix: settings.suffix }), blob, notes: file.name.includes('note') ? ['A test note.'] : undefined }
      }
      const text = (await file.text()).toUpperCase()
      if (file.name.includes('pdf')) return { name: outputName(file.name, { extension: 'pdf', suffix: settings.suffix }), blob: new Blob(['%PDF-1.4\\n%%EOF'], { type: 'application/pdf' }) }
      if (file.name.includes('audio')) return { name: outputName(file.name, { extension: 'wav', suffix: settings.suffix }), blob: silentWav() }
      return { name: outputName(file.name, { extension: 'txt', suffix: settings.suffix }), blob: new Blob([text], { type: 'text/plain' }) }
    }, { signal, onProgress })
  },
})
`

const SINGLE_TOOL = `
import { createFileWorkflow } from '../../components/tool/file-workflow.js'
export default createFileWorkflow({
  accept: { extensions: ['png'], mimeTypes: ['image/png'], label: 'PNG images' },
  multiple: false,
  runLabel: 'Copy image',
  compare: true,
  async process(files) { return [{ name: files[0].name.replace(/\\.png$/, '') + '-copy.png', blob: files[0] }] },
})
`

const entry = (id, name, category) => `{
    id: '${id}', name: '${name}', category: '${category}', icon: 'ImageUp',
    description: 'Test-only tool used by the foundation tests.', keywords: ['test'], status: 'available',
    help: { steps: ['Add your files.', 'Check the settings.', 'Run it and download the result.'],
      faq: [{ q: 'Is this a real tool?', a: 'No, it only exists in the test build.' }], notes: ['Test note.'] },
  },`

const { check, report } = createRecorder()
let exitCode = 1
let fixture
let scratch

try {
  scratch = await mkdtemp(path.join(tmpdir(), 'nexaris-downloads-'))
  fixture = await buildFixture(async ({ read, write }) => {
    const registry = await read('src/tools/registry.js')
    await write(
      'src/tools/registry.js',
      registry.replace('export const TOOLS = [', `export const TOOLS = [\n  ${entry('foundation-test', 'Foundation Test', 'edit')}\n  ${entry('foundation-single', 'Foundation Single', 'convert')}`),
    )
    await write('src/tools/edit/foundation-test.js', MAIN_TOOL)
    await write('src/tools/convert/foundation-single.js', SINGLE_TOOL)
  })

  const site = await serveStatic(fixture.dist)
  const browser = await launchBrowser()
  const URL_MAIN = `${site.url}/tools/foundation-test/`
  const URL_SINGLE = `${site.url}/tools/foundation-single/`

  const openTool = async (url = URL_MAIN, { viewport = VIEWPORTS.desktop, colorScheme = 'light', acceptDownloads = true } = {}) => {
    const context = await browser.newContext({ viewport, colorScheme, acceptDownloads })
    const page = await newPage(context)
    await page.goto(url)
    await page.waitForSelector('.file-workflow')
    return page
  }
  const png = (name, w = 20, h = 10, color) => ({ name, mimeType: 'image/png', buffer: makePng(w, h, color) })
  const txt = (name, text = 'hello') => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
  const addFiles = async (page, files) => {
    await page.setInputFiles('.dropzone-input', files)
    await page.waitForTimeout(150)
  }
  const names = (page) => page.locator('.file-item .file-name').allTextContents()
  const runDisabled = (page) => page.locator('.run-button').getAttribute('aria-disabled')
  const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  const axe = async (page, label) => {
    await page.evaluate(axeSource)
    const violations = await page.evaluate(async () =>
      (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target}`),
    )
    check(`axe: ${label}`, violations.length === 0, violations.join('; '))
  }
  const runAndWait = async (page) => {
    await page.locator('.run-button').click()
    await page.waitForSelector('.results:not([hidden])', { timeout: 10000 })
  }
  const download = async (page, locator) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), locator.click()])
    const file = path.join(scratch, `${Math.random().toString(36).slice(2)}-${dl.suggestedFilename()}`)
    await dl.saveAs(file)
    return { name: dl.suggestedFilename(), bytes: await readFile(file), file }
  }

  // ── 1. Static HTML and page shell ─────────────────────────────────
  const staticHtml = await readFile(path.join(fixture.dist, 'tools/foundation-test/index.html'), 'utf8')
  check('static HTML has title, h1, help steps and FAQ before JavaScript runs',
    staticHtml.includes('<title>Foundation Test – Nexaris</title>') && staticHtml.includes('<h1>Foundation Test</h1>') &&
    staticHtml.includes('Check the settings.') && staticHtml.includes('Is this a real tool?'))
  check('static HTML has a canonical URL', staticHtml.includes('href="https://example.test/tools/foundation-test/"'))

  {
    const page = await openTool()
    check('exactly one h1 with the tool name', (await page.locator('h1').allTextContents()).join() === 'Foundation Test')
    check('description shown', (await page.locator('.tool-description').textContent()).includes('Test-only tool'))
    check('privacy note shown', (await page.locator('.tool-privacy').textContent()).includes('not uploaded'))
    const crumbs = await page.locator('.breadcrumb a').evaluateAll((links) => links.map((a) => [a.textContent, a.getAttribute('href')]))
    check('breadcrumb links to Home and the category', JSON.stringify(crumbs) === '[["Home","/"],["Edit","/edit/"]]', JSON.stringify(crumbs))
    check('breadcrumb marks the current page', (await page.locator('.breadcrumb [aria-current=page]').textContent()) === 'Foundation Test')
    check('header highlights the tool category', (await page.locator('.site-nav a[aria-current=true]').textContent()) === 'Edit')
    check('help steps rendered from registry data', (await page.locator('.help-steps li').count()) === 3)
    const details = page.locator('.help-faq details').first()
    await details.locator('summary').click()
    check('FAQ item expands', await details.evaluate((d) => d.open))
    check('help notes rendered', (await page.locator('.help-notes li').allTextContents()).join() === 'Test note.')
    check('empty state: run is disabled with an explanation',
      (await runDisabled(page)) === 'true' && (await page.locator('.run-hint').textContent()).includes('Add at least one file'))
    check('drop zone states accepted types and limits',
      (await page.locator('.dropzone-hint').textContent()).includes('PNG, JPG or TXT files') && (await page.locator('.dropzone-hint').textContent()).includes('6 files'))
    // favourite
    const fav = page.locator('.tool-header .fav-button')
    check('favourite starts unpressed', (await fav.getAttribute('aria-pressed')) === 'false')
    await fav.click()
    check('favourite toggles', (await fav.getAttribute('aria-pressed')) === 'true')
    check('favourite is stored', (await page.evaluate(() => localStorage.getItem('nexaris:favourites'))).includes('foundation-test'))
    await page.reload(); await page.waitForSelector('.file-workflow')
    check('favourite persists across reload', (await page.locator('.tool-header .fav-button').getAttribute('aria-pressed')) === 'true')
    check('no console errors on load', page.errors.length === 0, page.errors.join(' | '))
    await page.context().close()
  }

  // ── 2. File input: browse, drop, keyboard ─────────────────────────
  {
    const page = await openTool()
    await addFiles(page, [png('a.png'), png('b.png')])
    check('browse adds files', (await names(page)).join() === 'a.png,b.png')
    check('file count and total size shown', (await page.locator('.file-count').textContent()).startsWith('2 files'))
    check('image files get a thumbnail', (await page.locator('.file-thumb').count()) === 2)
    check('run becomes available', (await runDisabled(page)) === 'false')

    // drag over / leave / drop with synthetic events
    await page.evaluate(() => {
      const zone = document.querySelector('.dropzone')
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array([1, 2, 3])], 'dropped.txt', { type: 'text/plain' }))
      window.__transfer = transfer
      zone.dispatchEvent(new DragEvent('dragenter', { dataTransfer: transfer, bubbles: true, cancelable: true }))
    })
    check('drag over highlights the drop zone', await page.locator('.dropzone').evaluate((z) => z.classList.contains('is-dragover')))
    await page.evaluate(() => document.querySelector('.dropzone').dispatchEvent(new DragEvent('dragleave', { dataTransfer: window.__transfer, bubbles: true })))
    check('leaving removes the highlight', !(await page.locator('.dropzone').evaluate((z) => z.classList.contains('is-dragover'))))
    await page.evaluate(() => document.querySelector('.dropzone').dispatchEvent(new DragEvent('drop', { dataTransfer: window.__transfer, bubbles: true, cancelable: true })))
    await page.waitForTimeout(150)
    check('drop adds the file', (await names(page)).join() === 'a.png,b.png,dropped.txt')

    const prevented = await page.evaluate(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array([1])], 'x.png', { type: 'image/png' }))
      const event = new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
      document.querySelector('h1').dispatchEvent(event)
      return event.defaultPrevented
    })
    check('a file dropped outside the drop zone does not navigate away', prevented)
    check('and does not add a file', (await names(page)).length === 3)

    // keyboard: reach the button with Tab, open the picker with Enter
    await page.locator('.dropzone button').focus()
    check('the Choose button is focused', await page.evaluate(() => document.activeElement?.textContent?.includes('Choose files')))
    // Register the listener and wait for a round trip, so file-chooser interception is certainly on before the key press.
    const chooserPromise = page.waitForEvent('filechooser', { timeout: 10000 })
    await page.evaluate(() => 0)
    await page.keyboard.press('Enter')
    const chooser = await chooserPromise
    check('Enter on "Choose files" opens the file picker', chooser.isMultiple())
    await chooser.setFiles([png('c.png')])
    await page.waitForTimeout(150)
    check('files from the picker are added', (await names(page)).length === 4)
    await page.context().close()
  }

  // ── 3. Validation messages ────────────────────────────────────────
  {
    const page = await openTool()
    const alertText = () => page.locator('.tool-alerts [role=alert]').textContent()
    await addFiles(page, [{ name: 'photo.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a....') }])
    check('wrong type is rejected with the accepted types listed', (await alertText()).includes('photo.gif') && (await alertText()).includes('PNG, JPG or TXT files'))
    check('nothing was added', (await names(page)).length === 0)
    await addFiles(page, [{ name: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0) }])
    check('empty file rejected', (await alertText()).includes('empty'))
    await addFiles(page, [{ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(6 * 1024 * 1024, 1) }])
    check('too-large file rejected, limit stated', (await alertText()).includes('over the 5 MB limit'))
    await addFiles(page, [{ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('%PDF-1.4\nfake') }])
    check('a PDF renamed .png is rejected by content', (await alertText()).includes('looks like a PDF'))
    // Real files on disk keep a stable modified time, like files a user picks twice.
    const onDisk = {}
    for (const n of ['a.png', 'b.png']) { onDisk[n] = path.join(scratch, n); await writeFile(onDisk[n], makePng(20, 10)) }
    await addFiles(page, [onDisk['a.png']])
    check('a valid file clears the earlier error', (await page.locator('.tool-alerts [role=alert]').count()) === 0)
    await addFiles(page, [onDisk['a.png'], onDisk['b.png']])
    check('adding the same file again is reported as a duplicate, valid new file still added',
      (await alertText()).includes('already added') && (await names(page)).join() === 'a.png,b.png')
    await addFiles(page, ['c', 'd', 'e', 'f', 'g'].map((n) => png(`${n}.png`)))
    check('file count limit enforced and explained', (await names(page)).length === 6 && (await alertText()).includes('at most 6 files'))
    await axe(page, 'validation error state')
    await page.context().close()
  }

  // ── 4. Settings ───────────────────────────────────────────────────
  {
    const page = await openTool()
    await addFiles(page, [png('a.png')])
    check('conditional field hidden when it does not apply', !(await page.locator('[data-field=quality]').isVisible()))
    await page.selectOption('#main select', 'jpeg')
    check('conditional field appears', await page.locator('[data-field=quality]').isVisible())
    await page.locator('[data-field=quality] input').fill('40')
    check('range value is shown formatted', (await page.locator('[data-field=quality] output').textContent()) === '40%')
    await page.selectOption('#main select', 'png')
    await page.locator('[data-field=width] input').fill('')
    check('invalid setting shows an inline error', (await page.locator('[data-field=width] .field-error').textContent()).includes('Enter a value'))
    check('invalid input is marked', (await page.locator('[data-field=width] input').getAttribute('aria-invalid')) === 'true')
    check('run is blocked and says why', (await runDisabled(page)) === 'true' && (await page.locator('.run-hint').textContent()).includes('Fix the highlighted settings'))
    await page.locator('.run-button').click({ force: true })
    check('clicking the blocked run does nothing', (await page.locator('.results:not([hidden])').count()) === 0)
    await page.locator('[data-field=width] input').fill('500')
    check('out-of-range value is explained', (await page.locator('[data-field=width] .field-error').textContent()).includes('at most 200'))
    await axe(page, 'settings error state')
    await page.locator('[data-field=width] input').fill('30')
    check('fixing the setting re-enables run', (await runDisabled(page)) === 'false' && (await page.locator('[data-field=width] .field-error').isHidden()))
    await page.context().close()
  }

  // ── 5. Processing, results, downloads, recents ────────────────────
  {
    // An image the browser cannot display: the file list shows an icon, and the comparison shows the result alone
    const page = await openTool()
    await addFiles(page, [png('fine.png', 30, 10), { name: 'undisplayable.png', mimeType: 'image/png', buffer: Buffer.from('this is not really an image') }])
    await page.waitForTimeout(400)
    const fine = page.locator('.file-item[data-file-name="fine.png"]')
    const broken = page.locator('.file-item[data-file-name="undisplayable.png"]')
    check('a displayable image keeps its thumbnail', (await fine.locator('img.file-thumb').count()) === 1 && (await fine.locator('.file-icon').count()) === 0)
    check('an image the browser cannot display shows a file icon instead of a broken image', (await broken.locator('.file-icon').count()) === 1 && (await broken.locator('img').count()) === 0)
    check('the fallback icon keeps the layout (same box as a thumbnail)', await broken.locator('.file-icon').evaluate((el) => { const r = el.getBoundingClientRect(); return r.width === 40 && r.height === 40 }))
    await page.locator('.file-item[data-file-name="fine.png"] .icon-button[aria-label^=Remove]').click()
    await runAndWait(page)
    check('comparison with an undisplayable original shows the result alone', (await page.locator('.compare-stage.compare-single').count()) === 1 && (await page.locator('.compare-img').count()) === 1)
    check('the divider and its slider are not offered then', (await page.locator('.compare-slider').isHidden()) && (await page.locator('.compare-handle').count()) === 0)
    check('the remaining image is really displayed', await page.locator('.compare-img').evaluate((img) => img.complete && img.naturalWidth === 12))
    const note = await page.locator('.compare-note').textContent()
    check('the page says the original cannot be displayed', /can't display the original image, so only the result is shown/.test(note), note)
    check('no page errors from the fallback', page.errors.filter((e) => !/Failed to load resource/.test(e)).length === 0, page.errors.join('|'))
    await axe(page, 'comparison fallback (light)')
    await page.context().close()
  }
  {
    const page = await openTool()
    check('no recents before any run', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))) === null)
    await addFiles(page, [png('photo.png', 100, 50)])
    await runAndWait(page)
    check('results show a summary with the size change', (await page.locator('.results-summary').textContent()).includes('1 file ready'))
    check('focus moves to the results heading', await page.evaluate(() => document.activeElement?.id === 'results-heading'))
    check('result has an image preview', (await page.locator('.output-preview img').count()) === 1)
    check('result is named from the original', (await page.locator('.output-name').textContent()) === 'photo-out.png')
    check('before/after comparison is shown for one image', (await page.locator('.compare').count()) === 1)
    const slider = page.locator('.compare-slider')
    await slider.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    check('comparison slider works with the keyboard', (await slider.inputValue()) === '52')
    check('comparison position is applied', (await page.locator('.compare-stage').evaluate((s) => s.style.getPropertyValue('--compare-position'))) === '52%')
    check('comparison announces its value', (await slider.getAttribute('aria-valuetext')) === '52% before, 48% after')
    const dl = await download(page, page.locator('.output-item .button'))
    check('download has the sensible filename', dl.name === 'photo-out.png', dl.name)
    check('download is a real PNG of the requested width', dl.bytes.subarray(1, 4).toString() === 'PNG' && pngSize(dl.bytes).width === 50, JSON.stringify(pngSize(dl.bytes)))
    check('recents recorded after a successful run', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))).includes('foundation-test'))
    await axe(page, 'results with comparison (light)')

    // stale results
    await page.locator('[data-field=width] input').fill('60')
    check('changing settings after a run marks the result as out of date', await page.locator('.stale-note').isVisible(), `${await page.locator('.results').innerHTML().then((h) => h.slice(0, 200))} errors=${page.errors}`)
    check('the old result stays available', (await page.locator('.output-item').count()) === 1)
    await runAndWait(page)
    check('running again clears the out-of-date note', (await page.locator('.stale-note').count()) === 0)
    const second = await download(page, page.locator('.output-item .button'))
    check('re-run used the new settings', pngSize(second.bytes).width === 60)

    // changing the file list clears the results
    await page.locator('.file-item .icon-button[aria-label^=Remove]').click()
    check('removing a file clears the results', (await page.locator('.results:not([hidden])').count()) === 0)
    check('focus stays usable after removing the last file', await page.evaluate(() => document.activeElement?.closest('.dropzone') !== null))
    await page.context().close()
  }

  // ── 5b. Shared extras: add-time warnings, result notes, size line, dynamic help ──
  {
    const page = await openTool()
    check('a settings help text can depend on the values', (await page.locator('[data-field=suffix] .field-help').textContent()) === 'Names will end with -out')
    await page.locator('[data-field=suffix] input').fill('-x')
    check('and updates as the value changes', (await page.locator('[data-field=suffix] .field-help').textContent()) === 'Names will end with -x')
    await page.locator('[data-field=suffix] input').fill('-out')
    await addFiles(page, [png('warn-note.png', 30, 20), png('plain.png', 30, 20)])
    check('inspect() warnings appear under the file as soon as it is added', (await page.locator('.file-item[data-file-name="warn-note.png"] .file-note').textContent()).includes('Heads up: test warning.'))
    check('files without a warning have none', (await page.locator('.file-item[data-file-name="plain.png"] .file-note').count()) === 0)
    await axe(page, 'file warning state')
    await runAndWait(page)
    check('output notes appear under the result', (await page.locator('.output-item[data-output-name="warn-note-out.png"] .output-note').textContent()).includes('A test note.'))
    check('outputs without notes show none', (await page.locator('.output-item[data-output-name="plain-out.png"] .output-note').count()) === 0)
    const line = await page.locator('.output-item[data-output-name="plain-out.png"] .output-size').textContent()
    check('each result shows original → converted size and the change', /^\d+ B → \d+ B/.test(line) && /(smaller|larger|about the same)/.test(line), line)
    await page.locator('.file-item .icon-button[aria-label^="Remove warn-note"]').click()
    check('removing a file drops its warning', (await page.locator('.file-note').count()) === 0)
    await page.context().close()
  }

  // ── 6. Multiple outputs, ZIP, preview kinds ───────────────────────
  {
    const page = await openTool()
    await addFiles(page, [png('one.png'), png('two.png'), txt('note.txt', 'hello world'), txt('doc-pdf.txt'), txt('clip-audio.txt')])
    await runAndWait(page)
    check('five outputs listed', (await page.locator('.output-item').count()) === 5)
    check('no before/after slider for several files', (await page.locator('.compare').count()) === 0)
    check('text output previewed', (await page.locator('.preview-text').first().textContent()).includes('HELLO WORLD'))
    check('PDF output gets a document card with an open link', (await page.locator('.preview-card a').count()) === 1)
    check('audio output gets a player', (await page.locator('audio.preview-audio').count()) === 1)
    const zip = await download(page, page.getByRole('button', { name: /Download all as ZIP/ }))
    check('ZIP uses the tool-supplied name', zip.name === 'test-output.zip', zip.name)
    const entries = await readZip(new Blob([zip.bytes]))
    check('ZIP contains every output with the right names', entries.map((e) => e.name).join() === 'one-out.png,two-out.png,note-out.txt,doc-pdf-out.pdf,clip-audio-out.wav', entries.map((e) => e.name).join())
    check('ZIP text entry has the right content', new TextDecoder().decode(entries[2].data) === 'HELLO WORLD')
    let unzipOk = true
    try { execFileSync('unzip', ['-t', zip.file], { stdio: 'pipe' }) } catch (error) { unzipOk = error.code === 'ENOENT' }
    check('ZIP passes the system unzip integrity test', unzipOk)
    check('individual downloads exist for each result', (await page.locator('.output-item .button').count()) === 5)
    await axe(page, 'multiple results with previews')
    await page.context().close()
  }

  // ── 7. Failures ───────────────────────────────────────────────────
  {
    const page = await openTool()
    await addFiles(page, [png('good.png'), png('bad.png'), txt('crash.txt')])
    await runAndWait(page)
    check('good files still produce results when one fails', (await page.locator('.output-item').count()) === 1)
    const failures = await page.locator('.results .callout-error').textContent()
    check('a known failure shows its own message', failures.includes('bad.png') && failures.includes('This file is not valid.'))
    check('an unexpected failure shows a generic message without internals', failures.includes('crash.txt') && !failures.includes('internal secret') && failures.includes('Something went wrong'))
    await page.context().close()
  }
  {
    const page = await openTool()
    await addFiles(page, [png('bad.png')])
    await page.locator('.run-button').click()
    await page.waitForSelector('.tool-alerts [role=alert]')
    check('when nothing can be produced an error is shown', (await page.locator('.tool-alerts').textContent()).includes('Nothing could be produced'))
    check('no results are shown', (await page.locator('.results:not([hidden])').count()) === 0)
    check('a failed run is not recorded as a recent tool', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))) === null)
    check('run is available again after a failure', (await runDisabled(page)) === 'false')
    await page.locator('.file-item .icon-button[aria-label^=Remove]').click()
    await addFiles(page, [png('fine.png')])
    await page.locator('[data-field=suffix] input').fill('FAIL')
    await page.locator('.run-button').click()
    await page.waitForSelector('.callout-error')
    check('a thrown tool error is shown to the user', (await page.locator('.tool-alerts').textContent()).includes('The suffix FAIL is not allowed.'))
    await page.context().close()
  }

  // ── 8. Progress, cancel, locked controls ──────────────────────────
  {
    const page = await openTool()
    await addFiles(page, [png('a.png'), png('b.png')])
    await page.locator('[data-field=slow] input').check()
    await page.locator('.run-button').click()
    await page.waitForFunction(() => { const p = document.querySelector('.tool-progress'); return p && p.value > 0 && p.value < 1 })
    check('progress is shown while running', await page.locator('.tool-progress').isVisible())
    const value = await page.locator('.tool-progress').evaluate((p) => p.value)
    check('progress reflects real work (between 0 and 1)', value > 0 && value < 1, String(value))
    check('run button shows it is busy and is disabled', (await page.locator('.run-button').textContent()) === 'Processing…' && (await runDisabled(page)) === 'true')
    check('cancel is offered', await page.locator('.file-workflow >> text=Cancel').isVisible())
    check('inputs are locked while running',
      (await page.locator('.dropzone button').isDisabled()) && (await page.locator('.file-item .icon-button').first().isDisabled()) &&
      (await page.locator('.settings-fields').evaluate((f) => f.disabled)))
    await page.locator('.run-button').click({ force: true })
    check('a second run cannot be started', (await page.locator('.tool-progress').count()) === 1 && (await page.locator('.callout-error').count()) === 0)
    await axe(page, 'running state')
    await page.getByRole('button', { name: 'Cancel' }).click()
    const alertsAfterCancel = await page.locator('.tool-alerts').innerHTML()
    check('cancel stops immediately and says so', alertsAfterCancel.includes('cancelled'), alertsAfterCancel)
    check('no results after cancelling', (await page.locator('.results:not([hidden])').count()) === 0)
    check('controls are unlocked after cancelling', (await runDisabled(page)) === 'false' && !(await page.locator('.dropzone button').isDisabled()))
    await page.waitForTimeout(1500)
    check('a cancelled run never produces late results', (await page.locator('.results:not([hidden])').count()) === 0)
    check('cancelled run is not recorded as a recent tool', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))) === null)
    await page.locator('.run-button').click()
    await page.waitForSelector('.results:not([hidden])', { timeout: 15000 })
    check('running again after cancelling works', (await page.locator('.output-item').count()) === 2)
    await page.context().close()
  }

  // ── 9. Reorder, clear all, large files ────────────────────────────
  {
    const page = await openTool()
    await addFiles(page, [png('a.png'), png('b.png'), png('c.png')])
    check('first item cannot move up, last cannot move down',
      (await page.getByRole('button', { name: 'Move a.png up' }).isDisabled()) && (await page.getByRole('button', { name: 'Move c.png down' }).isDisabled()))
    await page.getByRole('button', { name: 'Move c.png up' }).click()
    check('items can be reordered', (await names(page)).join() === 'a.png,c.png,b.png')
    await page.getByRole('button', { name: 'Remove c.png' }).click()
    check('items can be removed individually', (await names(page)).join() === 'a.png,b.png')

    const clear = page.getByRole('button', { name: 'Clear all' })
    await clear.click()
    check('clear all asks for confirmation', await page.locator('dialog[open]').isVisible())
    check('cancel is the focused default', await page.evaluate(() => document.activeElement?.textContent === 'Cancel'))
    await axe(page, 'confirm dialog open')
    await page.keyboard.press('Escape')
    check('Escape keeps the files', (await names(page)).length === 2 && (await page.locator('dialog[open]').count()) === 0)
    check('focus returns to Clear all', await page.evaluate(() => document.activeElement?.textContent?.includes('Clear all')))
    await clear.click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    check('Cancel keeps the files', (await names(page)).length === 2)
    await clear.click()
    await page.getByRole('button', { name: 'Remove all' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.file-item').length === 0)
    check('confirming removes every file', (await names(page)).length === 0 && (await runDisabled(page)) === 'true')

    await page.context().close()
  }

  // ── 10. Single-file tool ──────────────────────────────────────────
  {
    const page = await openTool(URL_SINGLE)
    check('single-file wording', (await page.locator('.dropzone button').textContent()).includes('Choose a file') && (await page.locator('#files-heading').textContent()) === 'Your file')
    check('single-file input is not multiple', !(await page.locator('.dropzone-input').evaluate((i) => i.multiple)))
    check('tool with no settings says so', (await page.locator('.panel-empty').textContent()).includes('no settings'))
    check('header highlights the Convert category', (await page.locator('.site-nav a[aria-current=true]').textContent()) === 'Convert')
    await page.evaluate(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new ArrayBuffer(100 * 1024 * 1024)], 'huge.png', { type: 'image/png' }))
      document.querySelector('.dropzone').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
    })
    await page.waitForSelector('.file-item', { timeout: 15000 })
    check('a 100 MB file is not blocked when the tool sets no limit', (await names(page)).join() === 'huge.png')
    check('it gets a non-blocking warning', await page.locator('.tool-note').isVisible())
    await page.locator('.file-item .icon-button[aria-label^=Remove]').click()
    check('the warning goes away with the file', await page.locator('.tool-note').isHidden())
    await addFiles(page, [png('first.png')])
    await addFiles(page, [png('second.png')])
    check('a new file replaces the previous one', (await names(page)).join() === 'second.png')
    await page.evaluate(() => {
      const transfer = new DataTransfer()
      for (const n of ['x.png', 'y.png']) transfer.items.add(new File([new Uint8Array([1, 2])], n, { type: 'image/png' }))
      document.querySelector('.dropzone').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
    })
    await page.waitForTimeout(200)
    check('dropping two files keeps one and explains', (await names(page)).join() === 'x.png' && (await page.locator('.tool-alerts').textContent()).includes('Only one file'))
    check('no Clear all for a single file', await page.getByRole('button', { name: 'Clear all' }).isHidden())
    await addFiles(page, [png('final.png', 30, 30)])
    await runAndWait(page)
    check('single result has no ZIP button', (await page.getByRole('button', { name: /ZIP/ }).count()) === 0)
    check('single result is downloadable under its name', (await download(page, page.locator('.output-item .button'))).name === 'final-copy.png')
    await page.context().close()
  }

  // ── 11. Responsive layout and accessibility, light and dark ───────
  for (const scheme of ['light', 'dark']) {
    for (const [viewName, viewport] of Object.entries(VIEWPORTS)) {
      const tag = `${scheme}/${viewName}`
      const page = await openTool(URL_MAIN, { viewport, colorScheme: scheme })
      check(`[${tag}] empty state has no horizontal overflow`, (await overflow(page)) <= 0, `${await overflow(page)}px`)
      await axe(page, `${tag} empty state`)
      await addFiles(page, [png('a-rather-long-file-name-that-should-be-truncated-not-overflow-the-layout-at-all.png', 400, 300), png('b.png')])
      check(`[${tag}] file list has no horizontal overflow`, (await overflow(page)) <= 0, `${await overflow(page)}px`)
      const box = await page.locator('.run-button').boundingBox()
      check(`[${tag}] run button is at least 44px tall`, box.height >= 44, String(box.height))
      await axe(page, `${tag} with files`)
      await runAndWait(page)
      check(`[${tag}] results have no horizontal overflow`, (await overflow(page)) <= 0, `${await overflow(page)}px`)
      await axe(page, `${tag} results`)
      if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `foundation-${tag.replace('/', '-')}.png`), fullPage: true })
      check(`[${tag}] no console errors`, page.errors.length === 0, page.errors.join(' | '))
      await page.context().close()
    }
  }
  {
    const page = await openTool(URL_MAIN, { viewport: { width: 320, height: 700 } })
    await addFiles(page, [png('a.png')])
    await runAndWait(page)
    check('[320px] no horizontal overflow with results', (await overflow(page)) <= 0, `${await overflow(page)}px`)
    await page.context().close()
  }

  // ── 12. Keyboard-only flow ────────────────────────────────────────
  {
    const page = await openTool()
    await addFiles(page, [png('k.png')])
    await page.evaluate(() => document.querySelector('.run-button').focus())
    await page.keyboard.press('Enter')
    await page.waitForSelector('.results:not([hidden])')
    check('the run button works with Enter', (await page.locator('.output-item').count()) === 1)
    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('.output-item .button').focus()).then(() => page.keyboard.press('Space'))])
    check('download works with the keyboard', dl.suggestedFilename() === 'k-out.png')
    await page.context().close()
  }

  await browser.close()
  await site.close()
  exitCode = report('Foundation tests')
} catch (error) {
  console.error(error)
} finally {
  await fixture?.cleanup()
  if (scratch) await rm(scratch, { recursive: true, force: true })
}
process.exit(exitCode)
