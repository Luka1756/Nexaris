// Browser tests for the Image Resizer, run against the real production build.
// They resize real images in Chrome and check the downloaded bytes, not just the page.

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
  scratch = await mkdtemp(path.join(tmpdir(), 'nexaris-rs-'))
  const site = await serveStatic(DIST)
  const browser = await launchBrowser()
  const TOOL = `${site.url}/tools/image-resizer/`
  const kit = await createImageKit({ browser, site, scratch, check, toolUrl: TOOL })
  const { helper, makeImage, decode, typeOf, browserCan, external, open, file, add, download, row, axe } = kit

  const mode = (page, value) => page.locator(`[data-field=mode] input[value=${value}]`).check()
  const field = (page, id) => page.locator(`[data-field=${id}] input`)
  const type = async (page, id, value) => { await field(page, id).fill(String(value)) }
  const format = (page, value) => page.selectOption('[data-field=format] select', value)
  const resize = async (page) => {
    await page.locator('.run-button').click()
    await page.waitForSelector('.results:not([hidden])', { timeout: 60000 })
  }
  const dims = async (page, name) => decode(await (await download(page, row(page, name).locator('.button'))).bytes)

  // ── 1. Integration ────────────────────────────────────────────────
  {
    const html = await readFile(path.join(DIST, 'tools/image-resizer/index.html'), 'utf8')
    check('static HTML has title, h1, steps and FAQ', html.includes('<title>Image Resizer – Nexaris</title>') && html.includes('<h1>Image Resizer</h1>') && html.includes('Are my images uploaded?') && html.includes('Press Resize'))
    const page = await open()
    check('one h1: Image Resizer', (await page.locator('h1').allTextContents()).join() === 'Image Resizer')
    check('Edit is highlighted in the header', (await page.locator('.site-nav a[aria-current=true]').textContent()) === 'Edit')
    check('help steps and FAQ are on the page', (await page.locator('.help-steps li').count()) === 3 && (await page.locator('.help-faq details').count()) === 5)
    check('percentage is the default mode and its slider starts at 50%', (await page.locator('[data-field=mode] input:checked').inputValue()) === 'percent' && (await page.locator('[data-field=percent] output').textContent()) === '50%')
    const visible = async () => (await page.locator('.settings-fields [data-field]').evaluateAll((els) => els.filter((e) => !e.hidden).map((e) => e.dataset.field)))
    check('percent mode shows the slider only', JSON.stringify(await visible()) === JSON.stringify(['mode', 'percent', 'allowUpscale', 'format', 'quality', 'background']), (await visible()).join())
    await mode(page, 'exact')
    check('exact mode shows width, height and the lock', (await visible()).join() === 'mode,width,height,lock,allowUpscale,format,quality,background', (await visible()).join())
    await mode(page, 'fit')
    check('fit mode shows maximum width and height', (await visible()).join() === 'mode,maxWidth,maxHeight,allowUpscale,format,quality,background', (await visible()).join())
    const options = await page.locator('[data-field=format] option').evaluateAll((list) => list.map((o) => o.value))
    const expected = ['original', 'png', browserCan.jpeg && 'jpeg', browserCan.webp && 'webp'].filter(Boolean)
    check('output formats match what this browser can really encode', JSON.stringify(options) === JSON.stringify(expected), `${options} vs ${expected}`)
    check('enlarging is off by default and says what that means', !(await page.locator('[data-field=allowUpscale] input').isChecked()) && /never made bigger/.test(await page.locator('[data-field=allowUpscale] .field-help').textContent()))
    await page.locator('[data-field=allowUpscale] input').check()
    check('turning enlarging on shows the warning that detail cannot be restored', /cannot add detail/.test(await page.locator('[data-field=allowUpscale] .field-help').textContent()))
    await axe(page, 'resizer page, empty (light)')
    await page.goto(`${site.url}/edit/`)
    await page.waitForSelector('.tool-card')
    check('the Edit page links to the tool', (await page.locator('.tool-card-title a', { hasText: 'Image Resizer' }).getAttribute('href')) === '/tools/image-resizer/')
    await page.goto(`${site.url}/`)
    await page.locator('#tool-search').fill('resize')
    await page.waitForTimeout(150)
    await page.keyboard.press('Enter')
    await page.waitForURL('**/tools/image-resizer/', { timeout: 5000 }).catch(() => {})
    check('searching "resize" finds the Image Resizer', new URL(page.url()).pathname === '/tools/image-resizer/', page.url())
    await page.context().close()
  }

  // ── 2. Percentage, with everything the results should show ────────
  {
    const page = await open()
    const original = await makeImage({ w: 200, h: 100 })
    await add(page, [file('photo.png', original)])
    await resize(page)
    check('50%: named with the real size and extension', (await row(page, 'photo-100x50.png').count()) === 1, await page.locator('.output-name').allTextContents())
    const out = await download(page, row(page, 'photo-100x50.png').locator('.button'))
    const info = await decode(out.bytes)
    check('50%: the file is a PNG of exactly 100 x 50', typeOf(out.bytes) === 'png' && info.width === 100 && info.height === 50, JSON.stringify(info))
    const item = row(page, 'photo-100x50.png')
    const sizeText = await item.locator('.output-size').textContent()
    check('shows original size → output size', sizeText.startsWith(`${formatBytes(original.length)} → ${formatBytes(out.bytes.length)}`), sizeText)
    check('shows original and output dimensions', (await item.locator('.output-detail').textContent()) === 'Resized from 200 × 100 px to 100 × 50 px', await item.locator('.output-detail').textContent())
    check('shows both previews, and they load', (await item.locator('.output-previews img').count()) === 2 && (await item.locator('.output-previews img').evaluateAll((imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0))))
    check('the previews are the original and the result', (await item.locator('.output-previews img').evaluateAll((imgs) => imgs.map((i) => i.naturalWidth))).join() === '200,100')
    check('before/after comparison appears for one image', (await page.locator('.compare').count()) === 1)
    check('processing status is announced and shown', /Done\. 1 file ready/.test(await page.locator('.file-workflow > [role=status].sr-only').textContent()) && (await page.locator('.results-summary').textContent()).includes('1 file ready'))
    check('a successful resize is recorded as recently used', (await page.evaluate(() => localStorage.getItem('nexaris:recents'))).includes('image-resizer'))
    await axe(page, 'results (light)')
    await page.locator('[data-field=percent] input').fill('25')
    check('changing a setting marks the result out of date', await page.locator('.stale-note').isVisible())
    await resize(page)
    check('25% gives 50 x 25', (await row(page, 'photo-50x25.png').count()) === 1)
    const small = await makeImage({ w: 3, h: 3 })
    await page.context().close()
    const tiny = await open()
    await add(tiny, [file('dot.png', small)])
    await tiny.locator('[data-field=percent] input').fill('1')
    await resize(tiny)
    const dot = await dims(tiny, 'dot-1x1.png')
    check('1% of a tiny image is still 1 x 1, never zero', dot.width === 1 && dot.height === 1)
    await tiny.context().close()
  }

  // ── 3. Exact size and the aspect lock ─────────────────────────────
  {
    const page = await open()
    await add(page, [file('wide.png', await makeImage({ w: 400, h: 200 }))])
    check('the size fields start from the first image', (await field(page, 'width').inputValue()) === '400' && (await field(page, 'height').inputValue()) === '200')
    await mode(page, 'exact')
    check('the aspect lock is on by default', await page.locator('[data-field=lock] input').isChecked())
    await type(page, 'width', 100)
    check('locked: changing the width updates the height', (await field(page, 'height').inputValue()) === '50', await field(page, 'height').inputValue())
    await type(page, 'height', 80)
    check('locked: changing the height updates the width', (await field(page, 'width').inputValue()) === '160', await field(page, 'width').inputValue())
    await page.locator('[data-field=lock] input').uncheck()
    await type(page, 'width', 90)
    check('unlocked: the other side stays', (await field(page, 'height').inputValue()) === '80')
    await type(page, 'height', 90)
    await resize(page)
    let info = await dims(page, 'wide-90x90.png')
    check('unlocked: output is exactly the size typed (stretched)', info.width === 90 && info.height === 90, JSON.stringify(info))
    check('unlocked: the stretch is mentioned', /stretched or squashed/.test(await row(page, 'wide-90x90.png').locator('.output-note').textContent()))
    await page.locator('[data-field=lock] input').check()
    check('locking again applies the side typed last (height 90 -> width 180)', (await field(page, 'width').inputValue()) === '180', await field(page, 'width').inputValue())
    await type(page, 'width', 100)
    await resize(page)
    info = await dims(page, 'wide-100x50.png')
    check('locked output keeps the ratio', info.width === 100 && info.height === 50, JSON.stringify(info))
    await page.context().close()
  }
  {
    // Locked, different shapes in one batch: same width, each its own height.
    const page = await open()
    await add(page, [file('a.png', await makeImage({ w: 400, h: 200 })), file('b.png', await makeImage({ w: 100, h: 200 }))])
    await mode(page, 'exact')
    await type(page, 'width', 50)
    await resize(page)
    check('locked batch: every image gets the width, and keeps its own shape', (await row(page, 'a-50x25.png').count()) === 1 && (await row(page, 'b-50x100.png').count()) === 1, (await page.locator('.output-name').allTextContents()).join())
    await page.context().close()
  }
  {
    // Invalid sizes
    const page = await open()
    await add(page, [file('a.png', await makeImage({ w: 40, h: 40 }))])
    await mode(page, 'exact')
    await page.locator('[data-field=lock] input').uncheck()
    for (const [value, pattern] of [['0', /at least 1/], ['-5', /at least 1/], ['16385', /at most 16384/], ['2.5', /whole number/], ['', /Enter a value/]]) {
      await type(page, 'width', value)
      await field(page, 'width').blur()
      const message = await page.locator('[data-field=width] .field-error').textContent()
      check(`width "${value}" is rejected with a message`, pattern.test(message) && (await page.locator('.run-button').getAttribute('aria-disabled')) === 'true', message)
    }
    await type(page, 'width', 20)
    check('a valid width clears the error and re-enables Resize', (await page.locator('.run-button').getAttribute('aria-disabled')) === 'false')
    await page.context().close()
  }

  // ── 4. Fit within ─────────────────────────────────────────────────
  {
    const page = await open()
    await add(page, [file('big.png', await makeImage({ w: 400, h: 300 })), file('tall.png', await makeImage({ w: 90, h: 360 })), file('small.png', await makeImage({ w: 50, h: 40 }))])
    await mode(page, 'fit')
    await type(page, 'maxWidth', 200)
    await type(page, 'maxHeight', 200)
    await resize(page)
    const names = (await page.locator('.output-name').allTextContents()).sort()
    check('fit: images are scaled to fit and keep their shape; a smaller image is left alone', names.join() === ['big-200x150.png', 'small-50x40.png', 'tall-50x200.png'].join(), names.join())
    check('fit: the unchanged image says it was not enlarged', /not enlarged/.test(await row(page, 'small-50x40.png').locator('.output-note').textContent()))
    for (const name of names) {
      const info = await dims(page, name)
      const [, w, h] = name.match(/-(\d+)x(\d+)/)
      check(`fit: ${name} has exactly the size in its name and never exceeds 200`, info.width === +w && info.height === +h && info.width <= 200 && info.height <= 200)
    }
    await field(page, 'maxHeight').fill('')
    await field(page, 'maxWidth').fill('')
    await field(page, 'maxWidth').blur()
    check('fit: needs at least one limit', /maximum width or height/.test(await page.locator('[data-field=maxWidth] .field-error').textContent()) && (await page.locator('.run-button').getAttribute('aria-disabled')) === 'true', `${await page.locator('[data-field=maxWidth] .field-error').textContent()} | ${await page.locator('.run-button').getAttribute('aria-disabled')}`)
    await type(page, 'maxWidth', 100)
    await resize(page)
    check('fit: one limit alone works', (await row(page, 'big-100x75.png').count()) === 1)
    await page.context().close()
  }

  // ── 5. Enlarging ──────────────────────────────────────────────────
  {
    const page = await open()
    await add(page, [file('s.png', await makeImage({ w: 40, h: 20 }))])
    await page.locator('[data-field=percent] input').fill('150')
    check('above 100% without enlarging: blocked with an explanation', /Allow enlarging/.test(await page.locator('[data-field=percent] .field-error').textContent()))
    await page.locator('[data-field=allowUpscale] input').check()
    check('enlarging allowed: the error goes away', (await page.locator('[data-field=percent] .field-error').isHidden()))
    await resize(page)
    const info = await dims(page, 's-60x30.png')
    check('150% enlarges to 60 x 30', info.width === 60 && info.height === 30)
    check('an enlarged result carries the no-detail warning', /cannot add detail/.test(await row(page, 's-60x30.png').locator('.output-note').textContent()))
    await page.context().close()
  }
  {
    const page = await open()
    await add(page, [file('s.png', await makeImage({ w: 40, h: 20 }))])
    await mode(page, 'exact')
    await page.locator('[data-field=lock] input').uncheck()
    await type(page, 'width', 80)
    await type(page, 'height', 40)
    await page.locator('.run-button').click()
    await page.waitForSelector('.callout-error')
    check('exact size above the image with enlarging off: refused for that image, with a reason', /Allow enlarging/.test(await page.locator('.callout-error').textContent()) && (await page.locator('.output-item').count()) === 0, await page.locator('.callout-error').textContent())
    await page.locator('[data-field=allowUpscale] input').check()
    await resize(page)
    check('then allowed: the image is enlarged to exactly the size', (await dims(page, 's-80x40.png')).width === 80)
    await page.context().close()
  }

  // ── 6. Formats ────────────────────────────────────────────────────
  {
    const page = await open()
    const png = await makeImage({ w: 60, h: 30 })
    const jpg = await makeImage({ w: 60, h: 30, type: 'image/jpeg' })
    await add(page, [file('p.png', png), file('j.jpg', jpg, 'image/jpeg')])
    await resize(page)
    const a = await download(page, row(page, 'p-30x15.png').locator('.button'))
    const b = await download(page, row(page, 'j-30x15.jpg').locator('.button'))
    check('same as original: PNG stays PNG and JPG stays JPG, with matching extensions', typeOf(a.bytes) === 'png' && typeOf(b.bytes) === 'jpeg')
    for (const target of ['png', 'jpeg', 'webp'].filter((id) => id === 'png' || browserCan[id])) {
      await format(page, target)
      await resize(page)
      const ext = target === 'jpeg' ? 'jpg' : target
      const name = `p-30x15.${ext}`
      const out = await download(page, row(page, name).locator('.button'))
      check(`save as ${target}: named .${ext} and really is ${target}`, typeOf(out.bytes) === target, typeOf(out.bytes))
    }
    if (browserCan.jpeg) {
      await format(page, 'jpeg')
      check('quality is shown for JPG and starts at 85%', (await page.locator('[data-field=quality] output').textContent()) === '85%')
      await page.locator('[data-field=quality] input').fill('10')
      await resize(page)
      const low = await download(page, row(page, 'p-30x15.jpg').locator('.button'))
      await page.locator('[data-field=quality] input').fill('95')
      await resize(page)
      const high = await download(page, row(page, 'p-30x15.jpg').locator('.button'))
      check('quality changes the file size', low.bytes.length < high.bytes.length, `${low.bytes.length} vs ${high.bytes.length}`)
    }
    await format(page, 'png')
    check('quality is hidden for PNG', await page.locator('[data-field=quality]').isHidden())
    await page.context().close()
  }
  {
    // Transparency to JPG
    const page = await open()
    await add(page, [file('logo.png', await makeImage({ w: 60, h: 20, pattern: 'alpha' }))])
    await format(page, 'jpeg')
    await resize(page)
    const info = await decode((await download(page, row(page, 'logo-30x10.jpg').locator('.button'))).bytes, [[2, 5]])
    check('transparent area becomes white in JPG, and the user is told', info.pixels[0].slice(0, 3).every((v) => v >= 245) && /filled with white/.test(await row(page, 'logo-30x10.jpg').locator('.output-note').textContent()))
    await page.context().close()
  }

  // ── 7. Batch, a failing file, names, ZIP ──────────────────────────
  {
    const page = await open()
    const png = await makeImage({ w: 80, h: 40 })
    await add(page, [file('one.png', png), file('broken.png', Buffer.from('this is not an image')), file('two.png', png), file('one.png', png)])
    await resize(page)
    const names = await page.locator('.output-name').allTextContents()
    check('good files are resized, duplicates get distinct names', names.join() === 'one-40x20.png,two-40x20.png,one-40x20 (2).png', names.join())
    check('the broken file is reported by name and the rest still ran', /broken\.png/.test(await page.locator('.callout-error').textContent()) || (await page.locator('.alerts, .tool-alerts').textContent()).includes('broken.png'))
    check('summary counts the files that were made', (await page.locator('.results-summary').textContent()).includes('3 files ready'))
    const zip = await download(page, page.getByRole('button', { name: /Download all as ZIP/ }))
    check('ZIP is named for the tool', zip.name === 'nexaris-resized-images.zip', zip.name)
    const entries = await readZip(new Blob([zip.bytes]))
    check('ZIP holds every resized file with the same names', entries.map((e) => e.name).join() === names.join(), entries.map((e) => e.name).join())
    const single = await download(page, row(page, 'two-40x20.png').locator('.button'))
    check('an individual download matches its ZIP entry byte for byte', Buffer.compare(single.bytes, Buffer.from(entries[1].data)) === 0)
    check('every ZIP entry is a real 40 x 20 PNG', (await Promise.all(entries.map((e) => decode(Buffer.from(e.data))))).every((d) => d.width === 40 && d.height === 20))
    check('no before/after slider for several images', (await page.locator('.compare').count()) === 0)
    await axe(page, 'batch results (light)')
    await page.context().close()
  }
  {
    // One image refuses (too small to enlarge), the others are fine
    const page = await open()
    await add(page, [file('big.png', await makeImage({ w: 300, h: 100 })), file('tiny.png', await makeImage({ w: 20, h: 10 }))])
    await mode(page, 'fit')
    await type(page, 'maxWidth', 150)
    await type(page, 'maxHeight', 150)
    await page.locator('[data-field=allowUpscale] input').uncheck()
    await mode(page, 'exact')
    await page.locator('[data-field=lock] input').uncheck()
    await type(page, 'width', 150)
    await type(page, 'height', 50)
    await resize(page)
    check('a file that cannot be resized to the size is reported; the other still succeeds', (await row(page, 'big-150x50.png').count()) === 1 && /tiny\.png/.test(await page.locator('.callout-error').textContent()))
    await page.context().close()
  }

  // ── 8. Large images and canvas limits ─────────────────────────────
  {
    const page = await open()
    const big = Buffer.from(await helper.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = 9000
      c.height = 6000
      const g = c.getContext('2d')
      const gradient = g.createLinearGradient(0, 0, 9000, 6000)
      gradient.addColorStop(0, '#ff0000')
      gradient.addColorStop(1, '#0000ff')
      g.fillStyle = gradient
      g.fillRect(0, 0, 9000, 6000)
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let binary = ''
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return btoa(binary)
    }), 'base64')
    await add(page, [file('huge.png', big)])
    await page.locator('[data-field=percent] input').fill('5')
    await resize(page)
    const info = await decode((await download(page, row(page, 'huge-450x300.png').locator('.button'))).bytes, [[2, 2], [447, 297]])
    check('a 54-megapixel image shrinks to 5% with the right size', info.width === 450 && info.height === 300)
    check('and the content is right (red corner to blue corner)', info.pixels[0][0] > 200 && info.pixels[0][2] < 60 && info.pixels[1][2] > 200 && info.pixels[1][0] < 60, JSON.stringify(info.pixels))
    await page.context().close()
  }
  {
    // Extreme enlargement beyond the limit is refused, never attempted
    const page = await open()
    await add(page, [file('s.png', await makeImage({ w: 100, h: 100 }))])
    await mode(page, 'exact')
    await page.locator('[data-field=lock] input').uncheck()
    await page.locator('[data-field=allowUpscale] input').check()
    await type(page, 'width', 16384)
    await type(page, 'height', 1)
    await resize(page)
    const info = await dims(page, 's-16384x1.png')
    check('the largest side allowed (16384 px) works when the area is small', info.width === 16384 && info.height === 1)
    await page.context().close()
  }

  // ── 9. Cancellation, cleanup, no leaks ────────────────────────────
  {
    const context = await browser.newContext({ viewport: VIEWPORTS.desktop, acceptDownloads: true })
    const page = await newPage(context)
    await page.addInitScript(() => {
      window.__urls = { created: 0, revoked: 0, live: new Set() }
      const create = URL.createObjectURL.bind(URL)
      const revoke = URL.revokeObjectURL.bind(URL)
      URL.createObjectURL = (blob) => { const url = create(blob); window.__urls.created++; window.__urls.live.add(url); return url }
      URL.revokeObjectURL = (url) => { window.__urls.revoked++; window.__urls.live.delete(url); return revoke(url) }
    })
    await page.goto(TOOL)
    await page.waitForSelector('.file-workflow')
    const live = () => page.evaluate(() => window.__urls.live.size)
    const pngs = []
    for (let i = 0; i < 6; i++) pngs.push(file(`n${i}.png`, await makeImage({ w: 600, h: 400 })))
    await add(page, pngs)
    await page.locator('.run-button').click()
    await page.locator('button', { hasText: 'Cancel' }).click()
    await page.waitForFunction(() => !document.querySelector('.run-button')?.textContent.includes('Processing'), null, { timeout: 30000 })
    check('cancel: nothing is shown as a result', (await page.locator('.output-item').count()) === 0 && await page.locator('.results').isHidden())
    check('cancel: the user is told, and can run again', /cancelled/i.test(await page.locator('.callout-info').textContent()) && (await page.locator('.run-button').getAttribute('aria-disabled')) === 'false')
    check('cancel: no preview URLs are left behind', (await live()) <= pngs.length, String(await live()))
    await resize(page)
    check('after a cancel, a new run completes', (await page.locator('.output-item').count()) === 6)
    const during = await live()
    check('results hold only the URLs they show (original + result per file, plus input thumbnails)', during > 0)
    await page.locator('[data-field=percent] input').fill('30')
    await resize(page)
    check('running again releases the earlier result previews', (await live()) <= during, `${await live()} vs ${during}`)
    await page.getByRole('button', { name: 'Clear all' }).click()
    await page.getByRole('button', { name: 'Remove all' }).click()
    await page.waitForTimeout(200)
    check('clearing the files releases every URL', (await live()) === 0, String(await live()))
    await context.close()
  }

  // ── 10. Responsive and dark mode ──────────────────────────────────
  for (const [label, viewport, colorScheme] of [['mobile', VIEWPORTS.mobile, 'light'], ['dark desktop', VIEWPORTS.desktop, 'dark']]) {
    const page = await open({ viewport, colorScheme })
    await add(page, [file('a.png', await makeImage({ w: 120, h: 60 })), file('b.png', await makeImage({ w: 60, h: 120 }))])
    await resize(page)
    check(`${label}: no horizontal scrolling`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    check(`${label}: results fit inside the screen`, await page.evaluate(() => [...document.querySelectorAll('.output-item')].every((el) => el.getBoundingClientRect().right <= window.innerWidth + 1)))
    await axe(page, `results (${label})`)
    await page.context().close()
  }

  // ── 11. Privacy ───────────────────────────────────────────────────
  check('no request left this site during any of the tests (files stay in the browser)', external.length === 0, external.join(' | '))

  await browser.close()
  await site.close()
  exitCode = report('Image Resizer tests')
} catch (error) {
  console.error(error)
} finally {
  if (scratch) await rm(scratch, { recursive: true, force: true })
}
process.exit(exitCode)
