// Browser tests for the Image Compressor, run against the real production build.
// They compress real images in Chrome and check the downloaded bytes (format, size, pixels), not just the page.

import { readFile, rm, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEWPORTS, createRecorder, launchBrowser, newPage, serveStatic } from './harness.mjs'
import { createImageKit } from './image-kit.mjs'
import { formatBytes } from '../../src/utils/format.js'
import { readZip } from '../helpers/zip-reader.js'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
const { check, report } = createRecorder()
let exitCode = 1
let scratch

try {
  scratch = await mkdtemp(path.join(tmpdir(), 'nexaris-cmp-'))
  const site = await serveStatic(DIST)
  const browser = await launchBrowser()
  const TOOL = `${site.url}/tools/image-compressor/`
  const kit = await createImageKit({ browser, site, scratch, check, toolUrl: TOOL })
  const { helper, makeImage, decode, typeOf, browserCan, external, open, file, add, download, row, axe } = kit

  const mode = (page, value) => page.locator(`[data-field=mode] input[value=${value}]`).check()
  const preset = (page, value) => page.selectOption('[data-field=preset] select', value)
  const format = (page, value) => page.selectOption('[data-field=format] select', value)
  const setQuality = (page, value) => page.locator('[data-field=quality] input').fill(String(value))
  const compress = async (page) => {
    await page.locator('.run-button').click()
    await page.waitForSelector('.results:not([hidden])', { timeout: 120000 })
  }
  const names = (page) => page.locator('.output-name').allTextContents()
  const bytesOf = (page, name) => download(page, row(page, name).locator('.button'))
  const status = (page, name) => row(page, name).locator('.output-status').textContent()
  const notes = async (page, name) => (await row(page, name).locator('.output-note').allTextContents()).join(' ')
  const details = async (page, name) => (await row(page, name).locator('.output-detail').allTextContents()).join(' | ')
  // The largest difference in any colour channel between two images, decoded by the browser (null if sizes differ).
  const pixelDifference = (a, b) =>
    helper.evaluate(async ({ a, b }) => {
      const load = async (text) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))]))
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const g = canvas.getContext('2d')
        g.drawImage(bitmap, 0, 0)
        return { w: bitmap.width, h: bitmap.height, d: g.getImageData(0, 0, bitmap.width, bitmap.height).data }
      }
      const [x, y] = [await load(a), await load(b)]
      if (x.w !== y.w || x.h !== y.h) return null
      let worst = 0
      for (let i = 0; i < x.d.length; i++) worst = Math.max(worst, Math.abs(x.d[i] - y.d[i]))
      return worst
    }, { a: a.toString('base64'), b: b.toString('base64') })
  const withSegment = (jpeg, marker, body) => {
    const length = body.length + 2
    return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, marker, length >> 8, length & 255]), Buffer.from(body), jpeg.subarray(2)])
  }

  // ── 1. Integration ────────────────────────────────────────────────
  {
    const html = await readFile(path.join(DIST, 'tools/image-compressor/index.html'), 'utf8')
    check('static HTML has title, h1, steps and FAQ', html.includes('<title>Image Compressor – Nexaris</title>') && html.includes('<h1>Image Compressor</h1>') && html.includes('Are my images uploaded?') && html.includes('Press Compress'))
    const page = await open()
    check('one h1: Image Compressor', (await page.locator('h1').allTextContents()).join() === 'Image Compressor')
    check('Edit is highlighted in the header', (await page.locator('.site-nav a[aria-current=true]').textContent()) === 'Edit')
    check('help steps and FAQ are on the page', (await page.locator('.help-steps li').count()) === 3 && (await page.locator('.help-faq details').count()) === 5)
    const visible = async () => (await page.locator('.settings-fields [data-field]').evaluateAll((els) => els.filter((e) => !e.hidden).map((e) => e.dataset.field))).join()
    check('quality mode: preset, quality, format, background, PNG colours', (await visible()) === 'mode,preset,quality,format,background,reduceColours', await visible())
    check('balanced is the default preset at quality 80%', (await page.locator('[data-field=preset] select').inputValue()) === 'balanced' && (await page.locator('[data-field=quality] output').textContent()) === '80%')
    await mode(page, 'target')
    check('target mode: size and unit, no quality or preset', (await visible()) === 'mode,targetSize,targetUnit,format,background', await visible())
    check('target mode explains that it aims at, and does not promise, a size', /does not promise/.test(await page.locator('[data-field=mode] .field-help').textContent()))
    await mode(page, 'quality')
    const options = await page.locator('[data-field=format] option').evaluateAll((list) => list.map((o) => o.value))
    const expected = ['original', 'png', browserCan.jpeg && 'jpeg', browserCan.webp && 'webp'].filter(Boolean)
    check('output formats match what this browser can really encode', JSON.stringify(options) === JSON.stringify(expected), `${options} vs ${expected}`)
    await format(page, 'png')
    check('PNG: there is no quality slider and no preset-quality control', await page.locator('[data-field=quality]').isHidden())
    check('PNG explains it is lossless', /lossless and has no quality setting/.test(await page.locator('[data-field=format] .field-help').textContent()))
    check('PNG: the colour-reduction option is offered and labelled lossy', await page.locator('[data-field=reduceColours]').isVisible() && /lossy/i.test(await page.locator('[data-field=reduceColours]').textContent()))
    check('colour reduction is off by default', !(await page.locator('[data-field=reduceColours] input').isChecked()))
    await format(page, 'jpeg')
    check('JPG: no PNG colour option, background fill shown', await page.locator('[data-field=reduceColours]').isHidden() && await page.locator('[data-field=background]').isVisible())
    await format(page, 'original')
    check('quality help says each format has its own scale', /own scale/.test(await page.locator('[data-field=quality] .field-help').textContent()))
    await axe(page, 'compressor page, empty (light)')
    await page.goto(`${site.url}/edit/`)
    await page.waitForSelector('.tool-card')
    check('the Edit page links to the tool', (await page.locator('.tool-card-title a', { hasText: 'Image Compressor' }).getAttribute('href')) === '/tools/image-compressor/')
    await page.goto(`${site.url}/`)
    await page.locator('#tool-search').fill('compress')
    await page.waitForTimeout(150)
    await page.keyboard.press('Enter')
    await page.waitForURL('**/tools/image-compressor/', { timeout: 5000 }).catch(() => {})
    check('searching "compress" finds the Image Compressor', new URL(page.url()).pathname === '/tools/image-compressor/', page.url())
    await page.context().close()
  }

  // ── 2. Presets ────────────────────────────────────────────────────
  {
    const page = await open()
    const quality = () => page.locator('[data-field=quality] output').textContent()
    const checked = () => page.locator('[data-field=reduceColours] input').isChecked()
    await preset(page, 'light')
    check('Light: quality 90, colours not reduced', (await quality()) === '90%' && !(await checked()))
    await preset(page, 'strong')
    check('Strong: quality 60 and PNG colour reduction on (and visible)', (await quality()) === '60%' && (await checked()) && await page.locator('[data-field=paletteSize]').isVisible())
    check('Strong explains that loss may be visible', /loss may be visible/.test(await page.locator('[data-field=preset] .field-help').textContent()))
    await preset(page, 'balanced')
    check('Balanced: quality 80 and colours not reduced', (await quality()) === '80%' && !(await checked()))
    await setQuality(page, 73)
    check('changing the quality makes the preset Custom', (await page.locator('[data-field=preset] select').inputValue()) === 'custom')
    await setQuality(page, 90)
    check('landing on a preset’s values selects that preset again', (await page.locator('[data-field=preset] select').inputValue()) === 'light')
    await page.context().close()
  }
  {
    // Presets change the result, not just the label
    const page = await open()
    const photo = await makeImage({ w: 320, h: 240, type: 'image/jpeg', quality: 0.99 })
    await add(page, [file('p.jpg', photo, 'image/jpeg')])
    const sizes = {}
    for (const id of ['light', 'balanced', 'strong']) {
      await preset(page, id)
      await compress(page)
      sizes[id] = (await bytesOf(page, 'p-compressed.jpg')).bytes.length
    }
    check('presets give progressively smaller files (light > balanced > strong)', sizes.light > sizes.balanced && sizes.balanced > sizes.strong, JSON.stringify(sizes))
    await page.context().close()
  }

  // ── 3. Quality mode on a JPEG: everything the results should show ──
  {
    const page = await open()
    const original = await makeImage({ w: 320, h: 240, type: 'image/jpeg', quality: 0.99 })
    await add(page, [file('photo.jpg', original, 'image/jpeg')])
    await setQuality(page, 50)
    await compress(page)
    const out = await bytesOf(page, 'photo-compressed.jpg')
    check('JPG: named photo-compressed.jpg and really is a JPEG', typeOf(out.bytes) === 'jpeg')
    check('JPG: the dimensions are unchanged', (await decode(out.bytes)).width === 320 && (await decode(out.bytes)).height === 240)
    check('JPG: smaller than the original', out.bytes.length < original.length, `${out.bytes.length} vs ${original.length}`)
    const item = row(page, 'photo-compressed.jpg')
    check('status says Compressed', (await status(page, 'photo-compressed.jpg')).trim() === 'Compressed')
    const sizeText = await item.locator('.output-size').textContent()
    check('shows original → result sizes, as real numbers', sizeText.startsWith(`${formatBytes(original.length)} → ${formatBytes(out.bytes.length)}`), sizeText)
    const saved = original.length - out.bytes.length
    check('shows bytes saved and percentage saved', (await details(page, 'photo-compressed.jpg')).startsWith(`Saved ${formatBytes(saved)} (`) && (await details(page, 'photo-compressed.jpg')).includes('%)'), await details(page, 'photo-compressed.jpg'))
    check('shows the quality used', /Encoded at quality 50/.test(await details(page, 'photo-compressed.jpg')))
    check('shows original and compressed previews, and they load', (await item.locator('.output-previews img').count()) === 2 && (await item.locator('.output-previews img').evaluateAll((imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0))))
    check('before/after comparison for one image', (await page.locator('.compare').count()) === 1)
    const summary = await page.locator('.results-summary').textContent()
    check('batch summary shows totals and saving', summary.includes('1 file ready') && summary.includes(`${formatBytes(original.length)} → ${formatBytes(out.bytes.length)}`) && summary.includes('saved') && summary.includes('1 compressed'), summary)
    check('status is announced', /Done\. 1 file ready/.test(await page.locator('.file-workflow > [role=status].sr-only').textContent()))
    check('a successful compression is recorded as recently used', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))).includes('image-compressor'))
    await axe(page, 'results, compressed JPG (light)')
    await setQuality(page, 20)
    check('changing a setting marks the result out of date', await page.locator('.stale-note').isVisible())
    await compress(page)
    const lower = await bytesOf(page, 'photo-compressed.jpg')
    check('lower quality gives a smaller file', lower.bytes.length < out.bytes.length, `${lower.bytes.length} vs ${out.bytes.length}`)
    await page.context().close()
  }

  // ── 4. Larger than the original, and unchanged ────────────────────
  {
    const page = await open()
    const poor = await makeImage({ w: 320, h: 240, type: 'image/jpeg', quality: 0.1 })
    await add(page, [file('poor.jpg', poor, 'image/jpeg')])
    await preset(page, 'light')
    await setQuality(page, 100)
    await compress(page)
    const kept = await bytesOf(page, 'poor.jpg')
    check('larger result: the original is returned, byte for byte, under its own name', Buffer.compare(kept.bytes, poor) === 0)
    check('larger result: status says the original was kept', (await status(page, 'poor.jpg')).trim() === 'Original kept')
    check('larger result: explains it would have been larger', /would have made this .* larger \(\d+%\), so the original was kept/.test(await details(page, 'poor.jpg')), await details(page, 'poor.jpg'))
    check('larger result: the summary does not call it a saving', /nothing saved/.test(await page.locator('.results-summary').textContent()) && /1 kept as the original/.test(await page.locator('.results-summary').textContent()))
    check('larger result: the row shows the original size twice (no size change)', /about the same size/.test(await row(page, 'poor.jpg').locator('.output-size').textContent()))
    await page.context().close()
  }

  // ── 5. Target size ────────────────────────────────────────────────
  {
    const page = await open()
    const photo = await makeImage({ w: 600, h: 400, type: 'image/jpeg', quality: 0.99 })
    await add(page, [file('big.jpg', photo, 'image/jpeg')])
    await mode(page, 'target')
    await page.locator('[data-field=targetSize] input').fill('40')
    await compress(page)
    const out = await bytesOf(page, 'big-compressed.jpg')
    const target = 40 * 1024
    check('target 40 KB: the result is at or under the target', out.bytes.length <= target, `${out.bytes.length} vs ${target}`)
    check('target 40 KB: and close to it', out.bytes.length >= target * 0.8, `${out.bytes.length} vs ${target}`)
    check('target: really a JPEG of the same dimensions', typeOf(out.bytes) === 'jpeg' && (await decode(out.bytes)).width === 600)
    check('target: reports the quality found', /Encoded at quality \d+ \(the highest that fits the target\)/.test(await details(page, 'big-compressed.jpg')), await details(page, 'big-compressed.jpg'))
    check('target: status is Compressed, not claimed as exact', (await status(page, 'big-compressed.jpg')).trim() === 'Compressed')

    await page.locator('[data-field=targetSize] input').fill('0.04')
    await page.selectOption('[data-field=targetUnit] select', 'MB')
    await compress(page)
    const mb = await bytesOf(page, 'big-compressed.jpg')
    check('target in MB works (0.04 MB is about 41 KB)', mb.bytes.length <= Math.round(0.04 * 1024 * 1024) && mb.bytes.length >= 0.8 * 0.04 * 1024 * 1024, String(mb.bytes.length))

    await page.selectOption('[data-field=targetUnit] select', 'KB')
    await page.locator('[data-field=targetSize] input').fill('1')
    await compress(page)
    check('an impossible target is reported as not reached', (await status(page, 'big-compressed.jpg')).trim() === 'Target not reached', await status(page, 'big-compressed.jpg'))
    check('…with an explanation that is not a claim of success', /target was not reached/.test(await details(page, 'big-compressed.jpg')))
    const smallest = await bytesOf(page, 'big-compressed.jpg')
    check('…and the smallest result is still delivered, smaller than the original', smallest.bytes.length < photo.length && smallest.bytes.length > 1024, String(smallest.bytes.length))
    check('…and the summary mentions the miss', /1 missed the target/.test(await page.locator('.results-summary').textContent()))

    await page.locator('[data-field=targetSize] input').fill('5')
    await page.selectOption('[data-field=targetUnit] select', 'MB')
    await compress(page)
    const same = await bytesOf(page, 'big.jpg')
    check('a file already under the target is returned unchanged', Buffer.compare(same.bytes, photo) === 0 && (await status(page, 'big.jpg')).trim() === 'Unchanged')
    check('…and says why', /already .* under the 5 MB target/.test(await notes(page, 'big.jpg')), await notes(page, 'big.jpg'))
    await page.locator('[data-field=targetSize] input').fill('0')
    await page.locator('[data-field=targetSize] input').blur()
    check('an invalid target blocks the run with a message', /at least 1 KB|Enter/.test(await page.locator('[data-field=targetSize] .field-error').textContent()) && (await page.locator('.run-button').getAttribute('aria-disabled')) === 'true')
    await page.context().close()
  }

  // ── 6. PNG: lossless optimisation, transparency, limits ───────────
  {
    const page = await open()
    const graphic = await makeImage({ w: 400, h: 300, pattern: 'smooth' })
    await add(page, [file('g.png', graphic)])
    await compress(page)
    const name = (await names(page))[0]
    const out = await bytesOf(page, name)
    if (name === 'g-compressed.png') {
      check('PNG: smaller, still a PNG, named .png', typeOf(out.bytes) === 'png' && out.bytes.length < graphic.length, `${out.bytes.length} vs ${graphic.length}`)
      check('PNG: every pixel is exactly the same as the original', (await pixelDifference(graphic, out.bytes)) === 0)
      check('PNG: status Compressed with the saving', (await status(page, name)).trim() === 'Compressed' && /^Saved /.test(await details(page, name)))
      check('PNG: no claim of quality, and no colour reduction note', !/quality/i.test(await details(page, name)) && !/Colours were reduced/.test(await notes(page, name)))
    } else {
      check('PNG: already as small as we can make it, so the original is kept', name === 'g.png' && Buffer.compare(out.bytes, graphic) === 0)
    }
    await page.context().close()
  }
  {
    // A screenshot-like PNG with few colours: the case where PNG optimisation really pays
    const screenshot = Buffer.from(await helper.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 500; c.height = 300
      const g = c.getContext('2d')
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, 500, 300)
      g.fillStyle = '#1a73e8'; g.fillRect(20, 20, 200, 40)
      g.fillStyle = '#34a853'; g.fillRect(240, 20, 200, 40)
      g.fillStyle = '#eeeeee'; for (let i = 0; i < 10; i++) g.fillRect(20, 80 + i * 20, 460, 12)
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return btoa(s)
    }), 'base64')
    const page = await open()
    await add(page, [file('ui.png', screenshot)])
    await compress(page)
    const out = await bytesOf(page, 'ui-compressed.png')
    check('flat-colour PNG: much smaller than the browser’s own PNG, still a PNG', typeOf(out.bytes) === 'png' && out.bytes.length < screenshot.length * 0.9, `${out.bytes.length} vs ${screenshot.length}`)
    check('flat-colour PNG: exactly the same pixels', (await pixelDifference(screenshot, out.bytes)) === 0)
    await page.context().close()
  }
  {
    // Transparency
    const page = await open()
    const alpha = await makeImage({ w: 200, h: 100, pattern: 'alpha' })
    const soft = await makeImage({ w: 200, h: 100, pattern: 'soft' })
    await add(page, [file('hole.png', alpha), file('edge.png', soft)])
    await compress(page)
    for (const [source, original] of [['hole', alpha], ['edge', soft]]) {
      const list = await names(page)
      const name = list.find((n) => n.startsWith(source))
      const out = await bytesOf(page, name)
      const sample = await decode(out.bytes, [[10, 10], [150, 10]])
      const before = await decode(original, [[10, 10], [150, 10]])
      check(`${source}: transparency is preserved (same alpha at sampled points)`, JSON.stringify(sample.pixels.map((p) => p[3])) === JSON.stringify(before.pixels.map((p) => p[3])), JSON.stringify(sample.pixels))
      const difference = await pixelDifference(original, out.bytes)
      check(`${source}: pixels match the original`, difference !== null && difference <= (source === 'edge' ? 1 : 0), String(difference))
    }
    await page.context().close()
  }
  {
    // Lossy colour reduction: explicit and labelled; never used when it would not help; skipped for soft transparency
    const page = await open()
    const photoPng = await makeImage({ w: 300, h: 200, pattern: 'photo' })
    await add(page, [file('rich.png', photoPng)])
    await compress(page)
    const exactName = (await names(page))[0]
    const exactBytes = exactName === 'rich.png' ? photoPng.length : (await bytesOf(page, exactName)).bytes.length
    check('without reduction no colours are reduced', !/Colours were reduced/.test(await notes(page, exactName)))
    await format(page, 'png')
    await page.locator('[data-field=reduceColours] input').check()
    check('reducing colours marks the earlier result out of date', await page.locator('.stale-note').isVisible())
    await compress(page)
    const reducedName = (await names(page))[0]
    const reduced = await bytesOf(page, reducedName)
    check('reduced colours: a real PNG, smaller than the lossless result', typeOf(reduced.bytes) === 'png' && reduced.bytes.length < exactBytes, `${reduced.bytes.length} vs ${exactBytes}`)
    check('reduced colours: labelled lossy on the result', /Colours were reduced to 256 \(lossy\)/.test(await notes(page, reducedName)), await notes(page, reducedName))
    check('reduced colours: the picture is still close to the original', (await pixelDifference(photoPng, reduced.bytes)) < 90)
    await page.locator('[data-field=paletteSize] select').selectOption('16')
    await compress(page)
    check('16 colours says 16', /reduced to 16 /.test(await notes(page, (await names(page))[0])))
    await page.context().close()
  }
  {
    const page = await open()
    await add(page, [file('smooth.png', await makeImage({ w: 300, h: 200, pattern: 'smooth' }))])
    await format(page, 'png')
    await page.locator('[data-field=reduceColours] input').check()
    await compress(page)
    const name = (await names(page))[0]
    check('when reducing colours would not shrink the file, all colours are kept and it says so', /would not have made this file smaller, so all colours were kept/.test(await notes(page, name)), await notes(page, name))
    await page.context().close()
  }
  {
    const softGradient = Buffer.from(await helper.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 300; c.height = 200
      const g = c.getContext('2d')
      const gradient = g.createLinearGradient(0, 0, 300, 200)
      gradient.addColorStop(0, '#ff0000'); gradient.addColorStop(0.5, '#00ff88'); gradient.addColorStop(1, '#0000ff')
      g.globalAlpha = 0.5; g.fillStyle = gradient; g.fillRect(0, 0, 300, 200)
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return btoa(s)
    }), 'base64')
    const page = await open()
    await add(page, [file('veil.png', softGradient)])
    await format(page, 'png')
    await page.locator('[data-field=reduceColours] input').check()
    await compress(page)
    const name = (await names(page))[0]
    const out = await bytesOf(page, name)
    check('soft transparency: colour reduction is skipped and the user is told', /skipped because this image has soft/.test(await notes(page, name)) || name === 'veil.png', await notes(page, name))
    check('soft transparency: the pixels are unchanged (alpha within rounding)', (await pixelDifference(softGradient, out.bytes)) <= 1)
    await page.context().close()
  }
  {
    // PNG with a target: honest limitation
    const page = await open()
    await add(page, [file('g.png', await makeImage({ w: 400, h: 300, pattern: 'smooth' }))])
    await format(page, 'png')
    await mode(page, 'target')
    await page.locator('[data-field=targetSize] input').fill('1')
    await compress(page)
    const name = (await names(page))[0]
    check('PNG with a target: says a target cannot be aimed at, and reports it was not reached', /PNG is lossless and has no quality setting/.test(await notes(page, name)) && (await status(page, name)).trim() === 'Target not reached', `${await status(page, name)} / ${await notes(page, name)}`)
    await page.context().close()
  }

  // ── 7. Format conversion and transparency to JPG ──────────────────
  {
    const page = await open()
    const alpha = await makeImage({ w: 200, h: 100, pattern: 'alpha' })
    await add(page, [file('logo.png', alpha)])
    for (const target of ['jpeg', 'webp'].filter((id) => browserCan[id])) {
      await format(page, target)
      await setQuality(page, 60)
      await compress(page)
      const ext = target === 'jpeg' ? 'jpg' : target
      const name = (await names(page))[0]
      const out = await bytesOf(page, name)
      if (name === `logo-compressed.${ext}`) {
        check(`PNG saved as ${target}: really ${target}, named .${ext}`, typeOf(out.bytes) === target)
        if (target === 'jpeg') {
          const info = await decode(out.bytes, [[10, 10]])
          check('transparent area is filled white in JPG, and the result says so', info.pixels[0].slice(0, 3).every((v) => v >= 245) && /filled with white/.test(await notes(page, name)))
        }
      } else {
        check(`PNG saved as ${target}: if larger, the original PNG is kept under its own name`, name === 'logo.png' && Buffer.compare(out.bytes, alpha) === 0 && (await status(page, name)).trim() === 'Original kept')
      }
    }
    await page.context().close()
  }

  // ── 8. Metadata and colour profiles ───────────────────────────────
  {
    const page = await open()
    const chromeJpeg = await makeImage({ w: 320, h: 240, type: 'image/jpeg', quality: 0.99 })
    const withoutProfile = (jpeg) => {
      // Chrome's own JPEG encoder writes an ICC profile (APP2). Remove it to get a file with no embedded data at all.
      const parts = [jpeg.subarray(0, 2)]
      let at = 2
      while (at + 4 <= jpeg.length && jpeg[at] === 0xff && jpeg[at + 1] !== 0xda) {
        const length = (jpeg[at + 2] << 8) | jpeg[at + 3]
        if (jpeg[at + 1] !== 0xe2) parts.push(jpeg.subarray(at, at + 2 + length))
        at += 2 + length
      }
      parts.push(jpeg.subarray(at))
      return Buffer.concat(parts)
    }
    const plain = withoutProfile(chromeJpeg)
    const exif = withSegment(plain, 0xe1, Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from('MM\0*\0\0\0\b\0\0\0\0\0\0', 'latin1'), Buffer.from('NEXARIS-EXIF-MARKER')]))
    const icc = withSegment(plain, 0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0'), Buffer.from([1, 1]), Buffer.from('NEXARIS-ICC-MARKER'), Buffer.alloc(40)]))
    await add(page, [file('exif.jpg', exif, 'image/jpeg'), file('icc.jpg', icc, 'image/jpeg'), file('plain.jpg', plain, 'image/jpeg')])
    await setQuality(page, 60)
    await compress(page)
    check('embedded details in the original are reported as not kept', /Embedded details in the original .* are not kept/.test(await notes(page, 'exif-compressed.jpg')), await notes(page, 'exif-compressed.jpg'))
    check('a colour profile in the original is reported as not copied', /colour profile in the original is not copied/.test(await notes(page, 'icc-compressed.jpg')), await notes(page, 'icc-compressed.jpg'))
    check('a file with neither gets no such note', !/not kept|not copied/.test(await notes(page, 'plain-compressed.jpg')), await notes(page, 'plain-compressed.jpg'))
    const outExif = await bytesOf(page, 'exif-compressed.jpg')
    const outIcc = await bytesOf(page, 'icc-compressed.jpg')
    check('verified: the original EXIF data is not in the compressed file', !outExif.bytes.includes(Buffer.from('NEXARIS-EXIF-MARKER')) && !outExif.bytes.includes(Buffer.from('Exif\0\0MM')))
    check('verified: the original colour profile is not in the compressed file', !outIcc.bytes.includes(Buffer.from('NEXARIS-ICC-MARKER')))
    await page.context().close()
  }

  // ── 9. Batch, failure, names, ZIP ─────────────────────────────────
  {
    const page = await open()
    const jpeg = await makeImage({ w: 300, h: 200, type: 'image/jpeg', quality: 0.99 })
    const poor = await makeImage({ w: 300, h: 200, type: 'image/jpeg', quality: 0.05 })
    const graphic = await makeImage({ w: 300, h: 200, pattern: 'smooth' })
    await add(page, [file('a.jpg', jpeg, 'image/jpeg'), file('broken.png', Buffer.from('not an image')), file('g.png', graphic), file('poor.jpg', poor, 'image/jpeg'), file('a.jpg', jpeg, 'image/jpeg')])
    await setQuality(page, 70)
    await compress(page)
    const list = await names(page)
    check('good files are processed and duplicates get distinct names', list.includes('a-compressed.jpg') && list.includes('a-compressed (2).jpg') && new Set(list).size === list.length, list.join())
    check('the broken file is reported by name and the rest still ran', /broken\.png/.test(await page.locator('.callout-error').textContent()))
    check('the file that cannot shrink keeps its own name', list.includes('poor.jpg'))
    const summary = await page.locator('.results-summary').textContent()
    check('summary counts compressed and kept files', new RegExp(`${list.length} files ready`).test(summary) && /compressed/.test(summary) && /kept as the original/.test(summary), summary)
    const zip = await download(page, page.getByRole('button', { name: /Download all as ZIP/ }))
    check('ZIP is named for the tool', zip.name === 'nexaris-compressed-images.zip', zip.name)
    const entries = await readZip(new Blob([zip.bytes]))
    check('ZIP holds every output with the same names', entries.map((e) => e.name).join() === list.join(), entries.map((e) => e.name).join())
    const single = await bytesOf(page, 'a-compressed (2).jpg')
    check('an individual download matches its ZIP entry byte for byte', Buffer.compare(single.bytes, Buffer.from(entries[list.indexOf('a-compressed (2).jpg')].data)) === 0)
    const keptEntry = entries.find((e) => e.name === 'poor.jpg')
    check('the kept original in the ZIP is the untouched original', keptEntry && Buffer.compare(Buffer.from(keptEntry.data), poor) === 0)
    check('every compressed entry is a genuine JPEG or PNG matching its extension', entries.filter((e) => e.name.includes('-compressed')).every((e) => typeOf(Buffer.from(e.data)) === (e.name.endsWith('.png') ? 'png' : 'jpeg')))
    check('no before/after slider for several images', (await page.locator('.compare').count()) === 0)
    await axe(page, 'batch results (light)')
    await page.context().close()
  }

  // ── 10. A large image ─────────────────────────────────────────────
  {
    const page = await open()
    const big = Buffer.from(await helper.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 6000; c.height = 4000
      const g = c.getContext('2d')
      const gradient = g.createLinearGradient(0, 0, 6000, 4000)
      gradient.addColorStop(0, '#ff0000'); gradient.addColorStop(1, '#0000ff')
      g.fillStyle = gradient; g.fillRect(0, 0, 6000, 4000)
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return btoa(s)
    }), 'base64')
    await add(page, [file('huge.png', big)])
    const started = Date.now()
    await compress(page)
    const name = (await names(page))[0]
    const out = await bytesOf(page, name)
    const info = await decode(out.bytes, [[2, 2], [5997, 3997]])
    check('a 24-megapixel PNG is processed (taking ' + Math.round((Date.now() - started) / 1000) + 's) and keeps its size', info.width === 6000 && info.height === 4000, JSON.stringify([info.width, info.height]))
    check('and its content is right (red corner to blue corner)', info.pixels[0][0] > 200 && info.pixels[0][2] < 60 && info.pixels[1][2] > 200 && info.pixels[1][0] < 60, JSON.stringify(info.pixels))
    check('and the result is no larger than the original', out.bytes.length <= big.length)
    await page.context().close()
  }

  // ── 11. Cancellation, cleanup, no leaks ───────────────────────────
  {
    const context = await browser.newContext({ viewport: VIEWPORTS.desktop, acceptDownloads: true })
    const page = await newPage(context)
    await page.addInitScript(() => {
      window.__urls = { live: new Set() }
      const create = URL.createObjectURL.bind(URL)
      const revoke = URL.revokeObjectURL.bind(URL)
      URL.createObjectURL = (blob) => { const url = create(blob); window.__urls.live.add(url); return url }
      URL.revokeObjectURL = (url) => { window.__urls.live.delete(url); return revoke(url) }
    })
    await page.goto(TOOL)
    await page.waitForSelector('.file-workflow')
    const live = () => page.evaluate(() => window.__urls.live.size)
    const pngs = []
    for (let i = 0; i < 6; i++) pngs.push(file(`n${i}.png`, await makeImage({ w: 700, h: 500, pattern: 'smooth' })))
    await add(page, pngs)
    await page.locator('.run-button').click()
    await page.locator('button', { hasText: 'Cancel' }).click()
    await page.waitForFunction(() => !document.querySelector('.run-button')?.textContent.includes('Processing'), null, { timeout: 60000 })
    check('cancel: no results are shown', (await page.locator('.output-item').count()) === 0 && await page.locator('.results').isHidden())
    check('cancel: the user is told, and can run again', /cancelled/i.test(await page.locator('.callout-info').textContent()) && (await page.locator('.run-button').getAttribute('aria-disabled')) === 'false')
    check('cancel: no preview URLs are left behind', (await live()) <= pngs.length, String(await live()))
    await compress(page)
    check('after a cancel a new run completes', (await page.locator('.output-item').count()) === 6)
    const during = await live()
    await setQuality(page, 30)
    await compress(page)
    check('running again releases the earlier result previews', (await live()) <= during, `${await live()} vs ${during}`)
    await page.getByRole('button', { name: 'Clear all' }).click()
    await page.getByRole('button', { name: 'Remove all' }).click()
    await page.waitForTimeout(200)
    check('clearing the files releases every URL', (await live()) === 0, String(await live()))
    await context.close()
  }

  // ── 12. Responsive and dark mode ──────────────────────────────────
  for (const [label, viewport, colorScheme] of [['mobile', VIEWPORTS.mobile, 'light'], ['dark desktop', VIEWPORTS.desktop, 'dark']]) {
    const page = await open({ viewport, colorScheme })
    const poor = await makeImage({ w: 200, h: 120, type: 'image/jpeg', quality: 0.05 })
    await add(page, [file('a.jpg', await makeImage({ w: 200, h: 120, type: 'image/jpeg', quality: 0.99 }), 'image/jpeg'), file('poor.jpg', poor, 'image/jpeg')])
    await compress(page)
    check(`${label}: no horizontal scrolling`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check(`${label}: results fit inside the screen`, await page.evaluate(() => [...document.querySelectorAll('.output-item')].every((el) => el.getBoundingClientRect().right <= window.innerWidth + 1)))
    check(`${label}: every status has text, not only colour`, (await page.locator('.output-status').evaluateAll((els) => els.every((e) => e.textContent.trim().length > 3))))
    await axe(page, `results (${label})`)
    await page.context().close()
  }

  // ── 13. Privacy ───────────────────────────────────────────────────
  check('no request left this site during any of the tests (files stay in the browser)', external.length === 0, external.join(' | '))

  await browser.close()
  await site.close()
  exitCode = report('Image Compressor tests')
} catch (error) {
  console.error(error)
} finally {
  if (scratch) await rm(scratch, { recursive: true, force: true })
}
process.exit(exitCode)
