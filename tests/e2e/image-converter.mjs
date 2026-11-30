// Browser tests for the Image Converter, run against the real production build.
// They convert real images in Chrome and check the downloaded bytes, not just the page.

import { readFile, rm, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEWPORTS, createRecorder, launchBrowser, newPage, serveStatic } from './harness.mjs'
import { createImageKit } from './image-kit.mjs'
import { getFormat } from '../../src/lib/image/formats.js'
import { encodeGif } from '../../src/lib/image/gif.js'
import { formatBytes } from '../../src/utils/format.js'
import { makePng } from '../helpers/png.js'
import { readZip } from '../helpers/zip-reader.js'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
const { check, report } = createRecorder()
let exitCode = 1
let scratch

// Tiny valid 2 x 1 pixel images (also used by the page to probe decoders), as inputs the browser must decode.
const WEBP_SAMPLE = getFormat('webp').decodeSample
const AVIF_SAMPLE = getFormat('avif').decodeSample

try {
  scratch = await mkdtemp(path.join(tmpdir(), 'nexaris-ic-'))
  const site = await serveStatic(DIST)
  const browser = await launchBrowser()
  const TOOL = `${site.url}/tools/image-converter/`

  const kit = await createImageKit({ browser, site, scratch, check, toolUrl: TOOL })
  const { helper, makeImage, decode, typeOf, browserCan, external, open, file, add, choose, convert, download, row, axe } = kit

  // ── 1. Integration: page, navigation, help, options ───────────────
  {
    const html = await readFile(path.join(DIST, 'tools/image-converter/index.html'), 'utf8')
    check('static HTML has title, h1, steps and FAQ', html.includes('<title>Image Converter – Nexaris</title>') && html.includes('<h1>Image Converter</h1>') && html.includes('Are my images uploaded?') && html.includes('Press Convert'))
    const page = await open()
    const response = await page.goto(TOOL)
    check('tool page responds 200', response.status() === 200)
    await page.waitForSelector('.file-workflow')
    check('one h1: Image Converter', (await page.locator('h1').allTextContents()).join() === 'Image Converter')
    check('Convert is highlighted in the header', (await page.locator('.site-nav a[aria-current=true]').textContent()) === 'Convert')
    check('privacy statement is shown', (await page.locator('.tool-privacy').textContent()).includes('not uploaded'))
    check('drop zone names every accepted input type', (await page.locator('.dropzone-hint').textContent()).includes('PNG, JPG, WebP, AVIF or GIF images'))
    check('help steps and FAQ are on the page', (await page.locator('.help-steps li').count()) === 3 && (await page.locator('.help-faq details').count()) === 5)

    const options = await page.locator('[data-field=format] option').evaluateAll((list) => list.map((o) => o.value))
    const expected = ['png', browserCan.jpeg && 'jpeg', browserCan.webp && 'webp', browserCan.avif && 'avif', 'gif'].filter(Boolean)
    check('output formats match what this browser can really encode', JSON.stringify(options) === JSON.stringify(expected), `${options} vs ${expected}`)
    const help = await page.locator('[data-field=format] .field-help').textContent()
    if (!browserCan.avif) check('an unavailable format is explained', help.includes('AVIF output is not available in this browser'), help)
    else check('no "not available" text when every format works', !help.includes('not available'), help)
    check('JPG is the default and its quality starts at 85%', (await page.locator('[data-field=format] select').inputValue()) === 'jpeg' && (await page.locator('[data-field=quality] output').textContent()) === '85%')

    // Which settings are visible for each format
    for (const format of options) {
      await choose(page, format)
      const lossy = ['jpeg', 'webp', 'avif'].includes(format)
      check(`${format}: quality ${lossy ? 'shown' : 'hidden'}`, (await page.locator('[data-field=quality]').isVisible()) === lossy)
      check(`${format}: background fill ${format === 'jpeg' ? 'shown' : 'hidden'}`, (await page.locator('[data-field=background]').isVisible()) === (format === 'jpeg'))
    }
    await choose(page, 'jpeg')
    check('JPG explains that transparency is lost', (await page.locator('[data-field=format] .field-help').textContent()).includes('cannot store transparency'))
    await choose(page, 'gif')
    check('GIF explains its limits', /256 colours/.test(await page.locator('[data-field=format] .field-help').textContent()))
    await axe(page, 'tool page, empty (light)')

    await page.goto(`${site.url}/convert/`)
    await page.waitForSelector('.tool-card')
    check('the Convert page links to the tool', (await page.locator('.tool-card-title a', { hasText: 'Image Converter' }).getAttribute('href')) === '/tools/image-converter/')
    await page.goto(`${site.url}/`)
    await page.locator('#tool-search').fill('webp')
    await page.waitForTimeout(150)
    await page.keyboard.press('Enter')
    await page.waitForURL('**/tools/image-converter/', { timeout: 5000 }).catch(() => {})
    check('searching "webp" finds the Image Converter', new URL(page.url()).pathname === '/tools/image-converter/', page.url())
    await page.context().close()
  }

  // ── 2. Real conversions ───────────────────────────────────────────
  {
    // PNG -> JPG
    const page = await open()
    check('no recents before any conversion', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))) === null)
    const original = await makeImage({ w: 160, h: 90 })
    await add(page, [file('photo.png', original)])
    check('the Convert button is available once a file is added', (await page.locator('.run-button').getAttribute('aria-disabled')) === 'false')
    await convert(page)
    const out = await download(page, page.locator('.output-item .button'))
    check('PNG to JPG: named photo.jpg', out.name === 'photo.jpg', out.name)
    check('PNG to JPG: the file really is a JPEG', typeOf(out.bytes) === 'jpeg')
    const info = await decode(out.bytes)
    check('PNG to JPG: same dimensions', info.width === 160 && info.height === 90, JSON.stringify(info))
    const sizeText = await row(page, 'photo.jpg').locator('.output-size').textContent()
    check('result shows original size, converted size and the change', /→/.test(sizeText) && /(smaller|larger|about the same)/.test(sizeText), sizeText)
    check('the sizes shown are the real ones: original → converted', sizeText.startsWith(`${formatBytes(original.length)} → ${formatBytes(out.bytes.length)}`), `${sizeText} (original ${original.length}, converted ${out.bytes.length})`)
    check('before/after comparison appears for one image', (await page.locator('.compare').count()) === 1)
    check('a successful conversion is recorded as recently used', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))).includes('image-converter'))
    await axe(page, 'results, PNG to JPG (light)')
    await page.context().close()
  }
  {
    // Transparent PNG -> JPG, white then black
    const page = await open()
    await add(page, [file('logo.png', await makeImage({ w: 60, h: 20, pattern: 'alpha' }))])
    await convert(page)
    let out = await download(page, page.locator('.output-item .button'))
    let info = await decode(out.bytes, [[3, 3], [55, 3]])
    check('transparent PNG to JPG: transparent area becomes white by default', info.pixels[0].slice(0, 3).every((v) => v >= 250), JSON.stringify(info.pixels))
    check('the opaque part keeps its colour', info.pixels[1][0] > 220 && info.pixels[1][1] < 40 && info.pixels[1][2] < 40, JSON.stringify(info.pixels))
    const note = await row(page, 'logo.jpg').locator('.output-note').textContent()
    check('the user is told transparency was replaced', note.includes("JPG can't store transparency") && note.includes('white'), note)
    await page.locator('[data-field=background] input[value=black]').check()
    check('changing the fill marks the earlier result as out of date', await page.locator('.stale-note').isVisible())
    await convert(page)
    out = await download(page, page.locator('.output-item .button'))
    info = await decode(out.bytes, [[3, 3]])
    check('background can be black', info.pixels[0].slice(0, 3).every((v) => v <= 5), JSON.stringify(info.pixels))
    check('the note names the colour used', (await row(page, 'logo.jpg').locator('.output-note').textContent()).includes('black'))
    await page.context().close()
  }
  {
    // An opaque image to JPG has no transparency note
    const page = await open()
    await add(page, [file('flat.png', await makeImage({ w: 30, h: 30, pattern: 'smooth' }))])
    await convert(page)
    check('an opaque image gets no transparency warning', (await page.locator('.output-note').count()) === 0)
    await page.context().close()
  }
  {
    // Transparency kept for PNG, GIF; PNG -> PNG naming
    const page = await open()
    const alpha = await makeImage({ w: 60, h: 20, pattern: 'alpha' })
    await add(page, [file('logo.png', alpha)])
    await choose(page, 'png')
    await convert(page)
    let out = await download(page, page.locator('.output-item .button'))
    check('PNG to PNG never reuses the original name', out.name === 'logo-converted.png', out.name)
    check('PNG to PNG says it was already PNG', (await page.locator('.output-note').textContent()).includes('already PNG'))
    let info = await decode(out.bytes, [[3, 3], [55, 3]])
    check('PNG keeps transparency', info.pixels[0][3] === 0 && info.pixels[1][3] === 255, JSON.stringify(info.pixels))
    await choose(page, 'gif')
    await convert(page)
    out = await download(page, page.locator('.output-item .button'))
    check('PNG to GIF: named logo.gif and genuinely a GIF', out.name === 'logo.gif' && typeOf(out.bytes) === 'gif' && out.bytes.subarray(0, 6).toString() === 'GIF89a', out.name)
    info = await decode(out.bytes, [[3, 3], [55, 3]])
    check('GIF decodes in the browser with the right size', info.width === 60 && info.height === 20, JSON.stringify(info))
    check('GIF keeps transparency as on/off', info.pixels[0][3] === 0 && info.pixels[1][3] === 255 && info.pixels[1][0] === 255, JSON.stringify(info.pixels))
    check('no GIF warning when nothing was lost', (await page.locator('.output-note').count()) === 0, await page.locator('.output-note').allTextContents().then((t) => t.join('|')))
    await page.context().close()
  }
  {
    // Soft edges and colour reduction are reported for GIF
    const page = await open()
    await add(page, [file('soft.png', await makeImage({ w: 40, h: 10, pattern: 'soft' })), file('gradient.png', await makeImage({ w: 120, h: 120, pattern: 'smooth' }))])
    await choose(page, 'gif')
    await convert(page)
    check('GIF: semi-transparent edges are reported', (await row(page, 'soft.gif').locator('.output-note').textContent()).includes('soft edges were hardened'))
    check('GIF: colour reduction is reported', (await row(page, 'gradient.gif').locator('.output-note').textContent()).includes('limited to 256 colours'))
    const gif = await download(page, row(page, 'gradient.gif').locator('.button'))
    const info = await decode(gif.bytes, [[10, 10]])
    check('a reduced GIF still decodes, close to the original colour', info.width === 120 && Math.abs(info.pixels[0][0] - (10 * 255) / 120) < 40, JSON.stringify(info.pixels))
    await page.context().close()
  }
  {
    // JPEG -> WebP: quality changes the size
    if (browserCan.webp) {
      const page = await open()
      const jpeg = await makeImage({ w: 220, h: 220, type: 'image/jpeg', quality: 0.95 })
      await add(page, [file('noise.jpg', jpeg, 'image/jpeg')])
      await choose(page, 'webp')
      const sizeFor = async (quality) => {
        await page.locator('[data-field=quality] input').fill(String(quality))
        await convert(page)
        const out = await download(page, page.locator('.output-item .button'))
        return out
      }
      const low = await sizeFor(15)
      const high = await sizeFor(95)
      check('JPEG to WebP: named noise.webp and genuinely WebP', low.name === 'noise.webp' && typeOf(low.bytes) === 'webp' && low.bytes.subarray(8, 12).toString() === 'WEBP')
      check('WebP decodes in the browser', (await decode(low.bytes)).width === 220)
      check('lower quality gives a smaller file', low.bytes.length < high.bytes.length, `${low.bytes.length} vs ${high.bytes.length}`)
      check('the reported size matches the real file', (await row(page, 'noise.webp').locator('.output-size').textContent()).includes(`→ ${formatBytes(high.bytes.length)}`))
      await page.context().close()
    }
  }
  if (browserCan.avif) {
    const page = await open()
    await add(page, [file('photo.png', await makeImage({ w: 80, h: 80 }))])
    await choose(page, 'avif')
    await convert(page)
    const out = await download(page, page.locator('.output-item .button'))
    check('PNG to AVIF is genuinely AVIF', out.name === 'photo.avif' && typeOf(out.bytes) === 'avif')
    check('AVIF decodes in the browser', (await decode(out.bytes)).width === 80)
    await page.context().close()
  } else {
    const page = await open()
    check('this browser cannot encode AVIF, so the option is not offered', (await page.locator('[data-field=format] option[value=avif]').count()) === 0)
    await page.context().close()
  }
  {
    // WebP and AVIF as inputs
    const page = await open()
    const webp = Buffer.from(WEBP_SAMPLE, 'base64')
    const avif = Buffer.from(AVIF_SAMPLE, 'base64')
    await add(page, [file('sample.webp', webp, 'image/webp'), file('sample.avif', avif, 'image/avif')])
    check('both inputs are accepted', (await page.locator('.file-item').count()) === 2)
    await choose(page, 'png')
    await convert(page)
    const outWebp = await download(page, row(page, 'sample.png').locator('.button'))
    check('WebP input to PNG: genuine PNG with the right size', typeOf(outWebp.bytes) === 'png' && (await decode(outWebp.bytes)).width === 2)
    check('AVIF input to PNG works when the browser can decode it', (await page.locator('.output-item').count()) === 2 && (await row(page, 'sample (2).png').count()) === 1, await page.locator('.output-name').allTextContents().then((t) => t.join('|')))
    await page.context().close()
  }

  // ── 3. Animated GIF ───────────────────────────────────────────────
  {
    const still = encodeGif({ width: 6, height: 6, data: new Uint8ClampedArray(6 * 6 * 4).fill(255) }).bytes
    const start = 13 + 3 * 2 ** ((still[10] & 7) + 1)
    const block = still.subarray(start, still.length - 1)
    const animated = Buffer.from([...still.subarray(0, start), ...block, ...block, ...block, 0x3b])
    const page = await open()
    await add(page, [file('still.gif', Buffer.from(still), 'image/gif'), file('spin.gif', animated, 'image/gif')])
    const notes = await page.locator('.file-item .file-note').allTextContents()
    check('an animated GIF is flagged as soon as it is added', notes.length === 1 && /animated GIF.*first frame/.test(notes[0]), notes.join('|'))
    check('only the animated file is flagged', (await page.locator('.file-item[data-file-name="still.gif"] .file-note').count()) === 0 && (await page.locator('.file-item[data-file-name="spin.gif"] .file-note').count()) === 1)
    await choose(page, 'png')
    await convert(page)
    check('the result repeats that only the first frame was converted', /animated GIF.*first frame/.test(await row(page, 'spin.png').locator('.output-note').textContent()))
    const out = await download(page, row(page, 'spin.png').locator('.button'))
    check('the animated GIF became a genuine still PNG', typeOf(out.bytes) === 'png' && (await decode(out.bytes)).width === 6)
    await axe(page, 'animated GIF warnings (light)')
    await page.context().close()
  }

  // ── 4. Validation and failures ────────────────────────────────────
  {
    const page = await open()
    const alertText = () => page.locator('.tool-alerts [role=alert]').textContent()
    await add(page, [file('notes.txt', Buffer.from('hello'), 'text/plain')])
    check('a text file is rejected, accepted types listed', (await alertText()).includes('PNG, JPG, WebP, AVIF or GIF images'))
    await add(page, [file('fake.png', Buffer.from('%PDF-1.4\nnot an image'))])
    check('a PDF renamed .png is rejected', (await alertText()).includes('looks like a PDF'))
    await add(page, [file('phone.jpg', Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]), 'image/jpeg')])
    check('a HEIC photo renamed .jpg is rejected with its real type named', (await alertText()).includes('HEIC/HEIF'))
    await add(page, [file('empty.png', Buffer.alloc(0))])
    check('an empty file is rejected', (await alertText()).includes('empty'))
    check('nothing invalid was added', (await page.locator('.file-item').count()) === 0)

    const onDisk = path.join(scratch, 'twice.png')
    await writeFile(onDisk, await makeImage({ w: 10, h: 10 }))
    await add(page, [onDisk])
    await add(page, [onDisk])
    check('the same file added twice is reported and kept once', (await alertText()).includes('already added') && (await page.locator('.file-item').count()) === 1)

    // a corrupt image next to good ones
    await add(page, [file('broken.png', Buffer.concat([makePng(4, 4).subarray(0, 40), Buffer.from('garbage garbage garbage')])), file('good.png', await makeImage({ w: 20, h: 20 }))])
    check('a corrupt file is accepted into the list (it looks like a PNG)', (await page.locator('.file-item').count()) === 3)
    await convert(page)
    check('good files in the batch still convert', (await page.locator('.output-item').count()) === 2 && (await row(page, 'good.jpg').count()) === 1)
    const failure = await page.locator('.results .callout-error').textContent()
    check('the corrupt file is reported by name, readably', failure.includes('broken.png') && failure.includes("couldn't be read as an image"), failure)
    check('the message does not leak internals', !/DOMException|InvalidState|TypeError/.test(failure))
    await axe(page, 'batch with a failure (light)')
    await page.context().close()
  }
  {
    const page = await open()
    await add(page, [file('broken.png', Buffer.concat([makePng(4, 4).subarray(0, 40), Buffer.from('garbage')]))])
    await page.locator('.run-button').click()
    await page.waitForSelector('.tool-alerts [role=alert]')
    check('when every file fails an error is shown and no result', (await page.locator('.tool-alerts').textContent()).includes('Nothing could be produced') && (await page.locator('.results:not([hidden])').count()) === 0)
    check('a failed conversion is not recorded as recently used', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))) === null)
    await page.context().close()
  }

  // ── 5. Batch, unique names, ZIP ───────────────────────────────────
  {
    const page = await open()
    const png = await makeImage({ w: 90, h: 60 })
    const jpg = await makeImage({ w: 90, h: 60, type: 'image/jpeg', quality: 0.9 })
    const gif = Buffer.from(encodeGif({ width: 5, height: 5, data: new Uint8ClampedArray(100).fill(200) }).bytes)
    await add(page, [file('photo.png', png), file('photo.jpg', jpg, 'image/jpeg'), file('small.gif', gif, 'image/gif')])
    await choose(page, browserCan.webp ? 'webp' : 'png')
    const ext = browserCan.webp ? 'webp' : 'png'
    await convert(page)
    const names = await page.locator('.output-name').allTextContents()
    check('batch names are right and unique', JSON.stringify(names) === JSON.stringify([`photo.${ext}`, `photo (2).${ext}`, `small.${ext}`]), names.join('|'))
    check('no comparison slider for a batch', (await page.locator('.compare').count()) === 0)
    check('each result shows original → converted size', (await page.locator('.output-size').allTextContents()).every((t) => t.includes(' → ')))
    check('summary counts the files', (await page.locator('.results-summary').textContent()).startsWith('3 files ready'))
    const zip = await download(page, page.getByRole('button', { name: /Download all as ZIP/ }))
    check('ZIP is named for the tool', zip.name === 'nexaris-converted-images.zip', zip.name)
    const entries = await readZip(new Blob([zip.bytes]))
    check('ZIP holds every converted file, correctly named', entries.map((e) => e.name).join() === names.join(), entries.map((e) => e.name).join())
    check('every ZIP entry is genuinely the chosen format', entries.every((e) => typeOf(Buffer.from(e.data)) === (ext === 'webp' ? 'webp' : 'png')))
    const single = await download(page, row(page, `photo (2).${ext}`).locator('.button'))
    check('an individual download matches its ZIP entry byte for byte', Buffer.compare(single.bytes, Buffer.from(entries[1].data)) === 0)
    await axe(page, 'batch results (light)')
    await page.context().close()
  }

  {
    // A GIF larger than one encoding band (about 1 million pixels) is converted in bands, correctly
    const page = await open()
    await add(page, [file('wide.png', await makeImage({ w: 2000, h: 1300, pattern: 'smooth' }))])
    await choose(page, 'gif')
    await convert(page)
    const gif = await download(page, row(page, 'wide.gif').locator('.button'))
    const info = await decode(gif.bytes, [[10, 10], [1990, 1290]])
    check('multi-band GIF: genuinely a GIF with the right size', typeOf(gif.bytes) === 'gif' && info.width === 2000 && info.height === 1300, JSON.stringify([info.width, info.height]))
    check('multi-band GIF: pixels from the first and last band decode sensibly', info.pixels[0][0] < info.pixels[1][0] + 255 && info.pixels.every((p) => p[3] === 255), JSON.stringify(info.pixels))
    await page.context().close()
  }

  // ── 6. Cancel ─────────────────────────────────────────────────────
  {
    const page = await open()
    const big = await makeImage({ w: 3000, h: 3000, pattern: 'smooth' })
    await add(page, [file('a.png', big), file('b.png', big), file('c.png', big), file('d.png', big)].map((f, i) => ({ ...f, name: `big${i}.png`, buffer: Buffer.from(f.buffer) })))
    await choose(page, 'gif')
    await page.locator('.run-button').click()
    await page.waitForFunction(() => { const p = document.querySelector('.tool-progress'); return p && p.value > 0 && p.value < 1 }, null, { timeout: 60000 })
    check('real progress is shown during conversion', await page.locator('.tool-progress').isVisible())
    check('controls are locked while converting', (await page.locator('.dropzone button').isDisabled()) && (await page.locator('.settings-fields').evaluate((f) => f.disabled)))
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.waitForFunction(() => document.querySelector('.tool-alerts')?.textContent.includes('cancelled'), null, { timeout: 60000 })
    check('cancelling says so and produces no results', (await page.locator('.results:not([hidden])').count()) === 0)
    check('controls are available again', (await page.locator('.run-button').getAttribute('aria-disabled')) === 'false' && !(await page.locator('.dropzone button').isDisabled()))
    await page.waitForTimeout(3000)
    check('a cancelled batch never shows late results', (await page.locator('.results:not([hidden])').count()) === 0)
    check('a cancelled run is not recorded as used', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))) === null)
    await page.context().close()
  }

  // ── 7. Responsive layout and accessibility, light and dark ────────
  for (const scheme of ['light', 'dark']) {
    for (const [name, viewport] of Object.entries(VIEWPORTS)) {
      const tag = `${scheme}/${name}`
      const page = await open({ viewport, colorScheme: scheme })
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      check(`[${tag}] empty tool has no horizontal overflow`, (await overflow()) <= 0, `${await overflow()}px`)
      await axe(page, `${tag} empty`)
      await add(page, [file('a-very-long-photo-name-that-must-be-truncated-and-never-break-the-layout-at-any-width.png', await makeImage({ w: 200, h: 100, pattern: 'alpha' })), file('second.png', await makeImage({ w: 50, h: 50 }))])
      check(`[${tag}] files listed without overflow`, (await overflow()) <= 0, `${await overflow()}px`)
      await convert(page)
      check(`[${tag}] results without overflow`, (await overflow()) <= 0, `${await overflow()}px`)
      await axe(page, `${tag} results with notes`)
      if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `image-converter-${scheme}-${name}.png`), fullPage: true })
      check(`[${tag}] no console errors`, page.errors.length === 0, page.errors.join(' | '))
      await page.context().close()
    }
  }
  {
    const page = await open({ viewport: { width: 320, height: 700 } })
    await add(page, [file('a.png', await makeImage({ w: 40, h: 40 }))])
    await convert(page)
    check('[320px] no horizontal overflow with results', (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0)
    await page.context().close()
  }

  // ── 8. Keyboard-only use ──────────────────────────────────────────
  {
    const page = await open()
    await page.locator('.dropzone button').focus()
    const chooserPromise = page.waitForEvent('filechooser', { timeout: 10000 })
    await page.evaluate(() => 0) // interception is certainly on before the key press
    await page.keyboard.press('Enter')
    const chooser = await chooserPromise
    await chooser.setFiles([file('k.png', await makeImage({ w: 30, h: 30 }))])
    await page.waitForTimeout(250)
    await page.locator('.run-button').focus()
    await page.keyboard.press('Enter')
    await page.waitForSelector('.results:not([hidden])')
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.output-item .button').focus().then(() => page.keyboard.press('Space'))])
    check('add, convert and download all work from the keyboard', dl.suggestedFilename() === 'k.jpg')
    await page.context().close()
  }

  // ── 8b. The surface and pipeline in a real browser ────────────────
  {
    // Serve the source files themselves, so the real browser.js and pipeline.js run in Chrome.
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
    const source = await serveStatic(repo)
    const page = await newPage(await browser.newContext())
    await page.goto(`${source.url}/vite.config.js`)
    const result = await page.evaluate(async () => {
      const { createBrowserEnv } = await import('/src/lib/image/browser.js')
      const { decodeToSurface, encodeSurface } = await import('/src/lib/image/pipeline.js')
      const env = createBrowserEnv()
      const pixel = (surface, x, y) => Array.from(surface.readRows(y, 1).subarray(x * 4, x * 4 + 4))
      const out = {}

      // A 4 x 2 picture: left half red, right half blue.
      const source = document.createElement('canvas')
      source.width = 4
      source.height = 2
      const context = source.getContext('2d')
      context.fillStyle = '#ff0000'
      context.fillRect(0, 0, 2, 2)
      context.fillStyle = '#0000ff'
      context.fillRect(2, 0, 2, 2)
      const bitmap = await createImageBitmap(source)

      const plain = env.createSurface(8, 4)
      plain.drawImage(bitmap)
      out.plain = { size: [plain.width, plain.height], topLeft: pixel(plain, 0, 0), blue: pixel(plain, 3, 1), beyond: pixel(plain, 6, 3) }

      const region = env.createSurface(10, 10)
      region.drawImage(bitmap, { sx: 2, sy: 0, sw: 2, sh: 2 }) // the blue half, stretched over the whole surface (the very left edge blends with its red neighbour, so it is not checked)
      out.region = { centre: pixel(region, 5, 5), upper: pixel(region, 6, 1), farCorner: pixel(region, 9, 9) }

      const green = env.createSurface(8, 8)
      green.canvas.getContext('2d').fillStyle = '#00ff00'
      green.canvas.getContext('2d').fillRect(0, 0, 8, 8)
      const target = env.createSurface(16, 16)
      target.drawSurface(green, { dx: 8, dy: 8 })
      out.surface = { inside: pixel(target, 12, 12), outside: pixel(target, 2, 2) }

      // Both stages with a real PNG file: explicit output size, encode, release.
      const redBlob = await new Promise((resolve) => {
        const c = document.createElement('canvas')
        c.width = 12
        c.height = 6
        const g = c.getContext('2d')
        g.fillStyle = '#ff0000'
        g.fillRect(0, 0, 12, 6)
        c.toBlob(resolve, 'image/png')
      })
      const decoded = await decodeToSurface(new File([redBlob], 'red.png'), env, { size: { width: 6, height: 3 } })
      out.decoded = { size: [decoded.width, decoded.height], source: [decoded.sourceWidth, decoded.sourceHeight], pixel: pixel(decoded.surface, 3, 1), type: decoded.type }
      const encoded = await encodeSurface(decoded.surface, { format: 'png' }, env)
      const back = await createImageBitmap(encoded.blob)
      out.encoded = { size: [back.width, back.height], bytes: Array.from(new Uint8Array(await encoded.blob.slice(0, 4).arrayBuffer())) }
      const canvas = decoded.surface.canvas
      decoded.release()
      decoded.release() // harmless the second time
      out.released = [canvas.width, canvas.height]
      return out
    })
    check('surface: drawImage without a region draws at natural size in the top left', JSON.stringify(result.plain.size) === '[8,4]' && result.plain.topLeft[0] === 255 && result.plain.blue[2] === 255 && result.plain.beyond[3] === 0, JSON.stringify(result.plain))
    check('surface: a source region is taken from the source and stretched over the destination', result.region.centre[2] === 255 && result.region.centre[0] === 0 && result.region.upper[2] === 255 && result.region.upper[0] === 0 && result.region.farCorner[2] === 255, JSON.stringify(result.region))
    check('surface: drawSurface puts another surface where asked and leaves the rest empty', result.surface.inside[1] === 255 && result.surface.inside[3] === 255 && result.surface.outside[3] === 0, JSON.stringify(result.surface))
    check('pipeline: an explicit size gives a surface of that size filled by the image', JSON.stringify(result.decoded.size) === '[6,3]' && JSON.stringify(result.decoded.source) === '[12,6]' && result.decoded.pixel[0] === 255 && result.decoded.type === 'png', JSON.stringify(result.decoded))
    check('pipeline: encoding a decoded surface gives a real PNG of that size', JSON.stringify(result.encoded.size) === '[6,3]' && result.encoded.bytes[1] === 0x50, JSON.stringify(result.encoded))
    check('surface: release frees the canvas, and releasing twice is harmless', JSON.stringify(result.released) === '[0,0]', JSON.stringify(result.released))
    await page.context().close()
    await source.close()
  }

  // ── 9. Privacy ────────────────────────────────────────────────────
  check('no request left this site during any of the tests (files stay in the browser)', external.length === 0, external.join(' | '))

  await browser.close()
  await site.close()
  exitCode = report('Image Converter tests')
} catch (error) {
  console.error(error)
} finally {
  if (scratch) await rm(scratch, { recursive: true, force: true })
}
process.exit(exitCode)
