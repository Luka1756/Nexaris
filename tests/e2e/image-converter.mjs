// Browser tests for the Image Converter, run against the real production build.
// They convert real images in Chrome and check the downloaded bytes, not just the page.

import { readFile, rm, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEWPORTS, axeSource, createRecorder, launchBrowser, newPage, serveStatic } from './harness.mjs'
import { encodeGif } from '../../src/lib/image/gif.js'
import { sniffBytes } from '../../src/utils/files.js'
import { formatBytes } from '../../src/utils/format.js'
import { makePng } from '../helpers/png.js'
import { readZip } from '../helpers/zip-reader.js'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
const { check, report } = createRecorder()
let exitCode = 1
let scratch

// Tiny valid 2 x 1 pixel images, used as inputs the browser must decode.
const WEBP_SAMPLE = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAEAAQAcJaQAA3AA/v3AgAA='
const AVIF_SAMPLE =
  'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A='

try {
  scratch = await mkdtemp(path.join(tmpdir(), 'nexaris-ic-'))
  const site = await serveStatic(DIST)
  const browser = await launchBrowser()
  const TOOL = `${site.url}/tools/image-converter/`

  // A page used only to make test images and to inspect results with the browser's own decoder.
  const helper = await newPage(await browser.newContext())
  await helper.goto(`${site.url}/`)

  const makeImage = async (spec) =>
    Buffer.from(
      await helper.evaluate(async ({ w, h, type, pattern, quality }) => {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        const image = ctx.createImageData(w, h)
        let seed = 7
        const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) >>> 24)
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4
            if (pattern === 'alpha') {
              const left = x < w / 2
              image.data.set(left ? [0, 0, 0, 0] : [255, 0, 0, 255], i)
            } else if (pattern === 'soft') {
              image.data.set([255, 0, 0, x < w / 2 ? 128 : 255], i)
            } else if (pattern === 'smooth') {
              image.data.set([(x * 255) / w, (y * 255) / h, ((x + y) * 255) / (w + h), 255], i)
            } else {
              image.data.set([(x * 255) / w, (y * 255) / h, random(), 255], i)
            }
          }
        }
        ctx.putImageData(image, 0, 0)
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality))
        const bytes = new Uint8Array(await blob.arrayBuffer())
        let binary = ''
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
        return btoa(binary)
      }, { type: 'image/png', pattern: 'photo', quality: 0.92, ...spec }),
      'base64',
    )

  // Decodes bytes with the browser and reads back size and sample pixels.
  const decode = (bytes, points = []) =>
    helper.evaluate(async ({ b64, points }) => {
      const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([data]))
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      return { width: bitmap.width, height: bitmap.height, pixels: points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data)) }
    }, { b64: Buffer.from(bytes).toString('base64'), points })

  const typeOf = (bytes) => sniffBytes(new Uint8Array(bytes.subarray(0, 1024)))

  const browserCan = await helper.evaluate(async () => {
    const can = async (mime) => {
      const c = document.createElement('canvas'); c.width = c.height = 2
      c.getContext('2d').fillRect(0, 0, 2, 2)
      const blob = await new Promise((r) => c.toBlob(r, mime, 0.8))
      return blob.type === mime
    }
    return { jpeg: await can('image/jpeg'), webp: await can('image/webp'), avif: await can('image/avif') }
  })

  const external = []
  const open = async ({ viewport = VIEWPORTS.desktop, colorScheme = 'light' } = {}) => {
    const context = await browser.newContext({ viewport, colorScheme, acceptDownloads: true })
    const page = await newPage(context)
    page.on('request', (request) => {
      const url = request.url()
      if (!url.startsWith(site.url) && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url)
    })
    await page.goto(TOOL)
    await page.waitForSelector('.file-workflow')
    return page
  }
  const file = (name, buffer, mimeType = 'image/png') => ({ name, mimeType, buffer })
  const add = async (page, files) => { await page.setInputFiles('.dropzone-input', files); await page.waitForTimeout(250) }
  const choose = (page, format) => page.selectOption('[data-field=format] select', format)
  const convert = async (page) => {
    await page.locator('.run-button').click()
    await page.waitForSelector('.results:not([hidden])', { timeout: 60000 })
  }
  const download = async (page, locator) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), locator.click()])
    const saved = path.join(scratch, `${Math.random().toString(36).slice(2)}-${dl.suggestedFilename()}`)
    await dl.saveAs(saved)
    return { name: dl.suggestedFilename(), bytes: await readFile(saved) }
  }
  const row = (page, name) => page.locator(`.output-item[data-output-name="${name}"]`)
  const axe = async (page, label) => {
    await page.evaluate(axeSource)
    const violations = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target}`))
    check(`axe: ${label}`, violations.length === 0, violations.join('; '))
  }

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
