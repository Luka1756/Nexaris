// Browser tests for the Video Compressor, run against the real production build in Chrome.
// They compress real videos and check the downloaded bytes (container, codecs, size, playback), not just the page.
// The heavy 4K stress test is in video-stress.mjs.

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEWPORTS, axeSource, createRecorder, launchBrowser, newPage } from './harness.mjs'
import { generateSample, probePlayback, serveWithKit, sniffCodecs } from './video-kit.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DIST = path.join(ROOT, 'dist')
const FIX = (name) => path.join(ROOT, 'tests/fixtures/video', name)
const { check, report } = createRecorder()
let exitCode = 1
let scratch

try {
  scratch = await mkdtemp(path.join(tmpdir(), 'nexaris-vid-'))
  const site = await serveWithKit(DIST, scratch)
  const browser = await launchBrowser()
  const TOOL = `${site.url}/tools/video-compressor/`

  const open = async ({ viewport = VIEWPORTS.desktop, colorScheme = 'light' } = {}) => {
    const context = await browser.newContext({ viewport, colorScheme, acceptDownloads: true })
    const page = await newPage(context)
    page.external = []
    page.on('request', (r) => { const u = r.url(); if (!u.startsWith(site.url) && !u.startsWith('data:') && !u.startsWith('blob:')) page.external.push(u) })
    await page.goto(TOOL)
    await page.waitForSelector('.dropzone-input', { state: 'attached', timeout: 30000 })
    return page
  }
  const add = async (page, file) => { await page.setInputFiles('.dropzone-input', typeof file === 'string' ? file : file); await page.waitForTimeout(700) }
  const field = (page, id) => page.locator(`[data-field=${id}]`)
  const choose = (page, id, value) => page.selectOption(`[data-field=${id}] select`, value)
  const optionValues = (page, id) => page.locator(`[data-field=${id}] option`).evaluateAll((o) => o.map((x) => x.value))
  const compress = async (page) => {
    await page.locator('.run-button').click()
    await page.waitForSelector('.results:not([hidden])', { timeout: 120000 })
  }
  const download = async (page) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.output-item .button').first().click()])
    const saved = path.join(scratch, `${Math.random().toString(36).slice(2)}-${dl.suggestedFilename()}`)
    await dl.saveAs(saved)
    return { name: dl.suggestedFilename(), bytes: await readFile(saved) }
  }
  const resultText = (page) => page.locator('.results').innerText()
  const alerts = (page) => page.locator('.callout').allInnerTexts().then((t) => t.join(' | '))
  const hint = (page) => page.locator('.run-hint, .hint-text').first().textContent().catch(() => '')

  // ── 1. Integration and lazy loading ─────────────────────────────────
  {
    const html = await readFile(path.join(DIST, 'tools/video-compressor/index.html'), 'utf8')
    check('static HTML has title, h1, steps and FAQ', html.includes('<title>Video Compressor – Nexaris</title>') && html.includes('<h1>Video Compressor</h1>') && html.includes('Is my video uploaded?') && html.includes('Press Compress'))

    // The video engine must not be part of the initial bundle: the home page never downloads it.
    const home = await (await browser.newContext()).newPage()
    const homeJs = []
    home.on('response', async (r) => { if (r.url().endsWith('.js')) homeJs.push({ url: r.url(), size: (await r.body().catch(() => Buffer.alloc(0))).length }) })
    await home.goto(site.url + '/')
    await home.waitForLoadState('networkidle')
    const biggestHome = Math.max(0, ...homeJs.map((j) => j.size))
    check('home page does not download the video engine', biggestHome < 200_000, `largest script on home: ${biggestHome} bytes`)
    await home.context().close()

    const page = await open()
    const toolBytes = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js')).map((r) => r.decodedBodySize))
    check('the engine loads (as its own chunk) on the tool page', Math.max(...toolBytes) > 500_000, `largest: ${Math.max(...toolBytes)}`)
    check('one h1: Video Compressor', (await page.locator('h1').allTextContents()).join() === 'Video Compressor')
    check('Edit is highlighted in the header', (await page.locator('.site-nav a[aria-current=true]').textContent()) === 'Edit')
    check('help steps and FAQ are on the page', (await page.locator('.help-steps li').count()) === 3 && (await page.locator('.help-faq details').count()) === 3)
    const visible = () => page.locator('.settings-fields [data-field]').evaluateAll((els) => els.filter((e) => !e.hidden).map((e) => e.dataset.field).join())
    check('settings: format, preset, size, audio (bitrate hidden)', (await visible(page)) === 'format,preset,resolution,audio', await visible(page))
    await choose(page, 'preset', 'custom')
    check('Custom shows the bitrate field', (await visible(page)).includes('customBitrate'))
    await field(page, 'customBitrate').locator('input').fill('20')
    check('a bitrate below the minimum is rejected', (await field(page, 'customBitrate').innerText()).includes('at least 100'))
    await field(page, 'customBitrate').locator('input').fill('2500')
    await choose(page, 'preset', 'balanced')
    check('the preset help says bitrate, not quality or CRF', /bitrate target, not a quality level or a file size/.test(await field(page, 'preset').innerText()) && !/crf/i.test(await page.locator('.settings-fields').innerText()))
    check('format offers what this browser can encode', (await optionValues(page, 'format')).includes('mp4') && (await optionValues(page, 'format')).includes('webm'), (await optionValues(page, 'format')).join())
    check('before a file is added only the original size is offered', (await optionValues(page, 'resolution')).join() === 'original')
    check('no external requests', page.external.length === 0, page.external.join())
    check('no console errors', page.errors.length === 0, page.errors.join('; '))
    await page.context().close()
  }

  // ── 2. Inspection, size choices, format following the input ─────────
  {
    const page = await open()
    await add(page, FIX('h264-aac-1280x720.mp4'))
    const list = await page.locator('.file-list').innerText()
    check('shows container, codecs, resolution, duration and size', /MP4 · H\.264 1280×720 · AAC · 0:03/.test(list) && /KB|MB/.test(list), list)
    check('only sizes smaller than the video are offered', (await optionValues(page, 'resolution')).join() === 'original,480,360', (await optionValues(page, 'resolution')).join())
    await add(page, FIX('h264-aac-320x180.mp4'))
    check('a small video offers no smaller size', (await optionValues(page, 'resolution')).join() === 'original')
    await add(page, FIX('vp9-opus-320x180.webm'))
    check('a WebM input selects WebM output', (await field(page, 'format').locator('select').inputValue()) === 'webm')
    check('WebM input is described', /WebM · VP9 320×180 · Opus/.test(await page.locator('.file-list').innerText()), await page.locator('.file-list').innerText())
    await add(page, FIX('h264-aac-320x180.mp4'))
    check('an MP4 input selects MP4 output', (await field(page, 'format').locator('select').inputValue()) === 'mp4')
    check('only one video at a time', (await page.locator('.file-list li, .file-item').count()) === 1)
    await page.context().close()
  }

  // ── 3. MP4 → MP4: real compression, audio copied ───────────────────
  {
    const page = await open()
    await add(page, FIX('h264-aac-1280x720.mp4'))
    const original = (await readFile(FIX('h264-aac-1280x720.mp4'))).length
    await compress(page)
    const text = await resultText(page)
    check('result says Compressed with sizes, savings and timing', /Compressed/.test(text) && /% smaller/.test(text) && /Saved .* \(\d+%\)/.test(text) && /Processed in/.test(text), text)
    check('result states the format and that AAC was kept as it is', /MP4 \(H\.264, AAC audio kept as it is\)/.test(text), text)
    check('result shows both resolutions', /1280×720 → 1280×720/.test(text))
    check('two video players: original and result', (await page.locator('.output-item video').count()) === 2)
    const { name, bytes } = await download(page)
    const codecs = sniffCodecs(bytes)
    check('downloaded file is an MP4 named -compressed', name === 'h264-aac-1280x720-compressed.mp4' && codecs.container === 'mp4', name)
    check('downloaded file is H.264 with AAC audio', codecs.h264 && codecs.aac, JSON.stringify(codecs))
    check('downloaded file is smaller than the original', bytes.length < original, `${bytes.length} vs ${original}`)
    const play = await probePlayback(page, bytes, 'video/mp4')
    check('downloaded file plays: 1280×720, ~3 s, picture not blank', play.width === 1280 && play.height === 720 && Math.abs(play.duration - 3) < 0.5 && play.notBlank, JSON.stringify(play))
    check('no console errors', page.errors.length === 0, page.errors.join('; '))
    await page.context().close()
  }

  // ── 4. Resolution, presets ───────────────────────────────────────────
  {
    const page = await open()
    await add(page, FIX('h264-aac-1280x720.mp4'))
    const sizes = {}
    for (const preset of ['light', 'balanced', 'strong']) {
      await choose(page, 'preset', preset)
      await compress(page)
      sizes[preset] = (await download(page)).bytes.length
    }
    check('stronger presets give smaller files (light > balanced > strong)', sizes.light > sizes.balanced && sizes.balanced > sizes.strong, JSON.stringify(sizes))
    await choose(page, 'preset', 'balanced')
    await choose(page, 'resolution', '360')
    await compress(page)
    check('result shows the new resolution', /1280×720 → 640×360/.test(await resultText(page)), await resultText(page))
    const { bytes } = await download(page)
    const play = await probePlayback(page, bytes, 'video/mp4')
    check('360p output really is 640×360', play.width === 640 && play.height === 360, JSON.stringify(play))
    check('360p output is smaller than the same video at 720p', bytes.length < sizes.balanced, `${bytes.length} vs ${sizes.balanced}`)
    // Custom bitrate
    await choose(page, 'resolution', 'original')
    await choose(page, 'preset', 'custom')
    await field(page, 'customBitrate').locator('input').fill('300')
    await compress(page)
    const custom = (await download(page)).bytes.length
    check('a custom 300 kbps bitrate gives a smaller file than Balanced', custom < sizes.balanced, `${custom} vs ${sizes.balanced}`)
    await page.context().close()
  }

  // ── 5. Audio handling ────────────────────────────────────────────────
  {
    const page = await open()
    await add(page, FIX('h264-aac-1280x720.mp4'))
    await choose(page, 'audio', 'remove')
    await compress(page)
    const text = await resultText(page)
    check('removing audio is stated in the result', /Audio will be removed, as you chose/.test(text) && /audio removed/.test(text), text)
    const { bytes } = await download(page)
    check('the file really has no audio', !sniffCodecs(bytes).aac && !sniffCodecs(bytes).opus && sniffCodecs(bytes).h264)
    await page.context().close()

    const silent = await open()
    await add(silent, FIX('h264-silent-320x180.mp4'))
    check('a video with no audio says so', /no audio/.test(await silent.locator('.file-list').innerText()))
    await compress(silent)
    check('and is compressed without inventing audio', !/Audio will/.test(await resultText(silent)) && !sniffCodecs((await download(silent)).bytes).aac)
    await silent.context().close()
  }

  // ── 6. WebM output and input ─────────────────────────────────────────
  {
    const page = await open()
    await add(page, FIX('h264-aac-1280x720.mp4'))
    await choose(page, 'format', 'webm')
    check('before processing, the AAC → Opus re-encode is stated next to the audio setting', /re-encoded to Opus/.test(await field(page, 'audio').innerText()), await field(page, 'audio').innerText())
    await compress(page)
    const text = await resultText(page)
    check('MP4 → WebM says the audio was re-encoded to Opus', /re-encoded to Opus/.test(text), text)
    const { name, bytes } = await download(page)
    const codecs = sniffCodecs(bytes)
    check('downloaded file is a WebM with VP9 (or VP8) and Opus', name.endsWith('.webm') && codecs.container === 'webm' && (codecs.vp9 || codecs.vp8) && codecs.opus, `${name} ${JSON.stringify(codecs)}`)
    const play = await probePlayback(page, bytes, 'video/webm')
    check('the WebM plays at the right size', play.width === 1280 && play.height === 720 && play.notBlank, JSON.stringify(play))
    await page.context().close()

    const web = await open()
    await add(web, FIX('vp9-opus-320x180.webm'))
    await compress(web)
    const out = await download(web)
    const c = sniffCodecs(out.bytes)
    check('WebM → WebM keeps Opus without re-encoding it', c.container === 'webm' && c.opus && !/re-encoded/.test(await resultText(web)), JSON.stringify(c))
    await choose(web, 'format', 'mp4')
    await compress(web)
    const mp4 = await download(web)
    const m = sniffCodecs(mp4.bytes)
    check('WebM → MP4 gives H.264 and keeps the Opus audio', m.container === 'mp4' && m.h264 && m.opus, JSON.stringify(m))
    await web.context().close()
  }

  // ── 7. HEVC and damaged files ────────────────────────────────────────
  {
    const probe = await open()
    const hevcDecodable = await probe.evaluate(async () => (await VideoDecoder.isConfigSupported({ codec: 'hvc1.1.6.L93.B0' })).supported)
    await probe.context().close()
    if (hevcDecodable) {
      console.log('  note: this browser can decode HEVC, so the HEVC refusal test was skipped')
    } else {
      const page = await open()
      await add(page, FIX('hevc-aac-320x180.mp4'))
      const text = await page.locator('.file-list').innerText()
      check('an HEVC video is explained as soon as it is added', /H\.265 \(HEVC\)/.test(text) || /HEVC/.test(await page.locator('main').innerText()), text)
      check('Compress is blocked, with the reason', (await page.locator('.run-button').getAttribute('aria-disabled')) === 'true' && /HEVC/.test(await page.locator('main').innerText()))
      await page.locator('.run-button').click({ force: true })
      await page.waitForTimeout(300)
      check('pressing it produces no result', await page.locator('.results').isHidden())
      await page.context().close()
    }

    const page = await open()
    const original = await readFile(FIX('h264-aac-1280x720.mp4'))
    await add(page, { name: 'cut-short.mp4', mimeType: 'video/mp4', buffer: original.subarray(0, Math.floor(original.length * 0.4)) })
    const t = await page.locator('main').innerText()
    check('a truncated MP4 is reported as damaged and cannot be compressed', /damaged|incomplete|not a readable/.test(t) && (await page.locator('.run-button').getAttribute('aria-disabled')) === 'true', t.slice(0, 300))
    await page.context().close()

    const junk = await open()
    await add(junk, { name: 'fake.mp4', mimeType: 'video/mp4', buffer: Buffer.from('this is not a video at all, just text '.repeat(40)) })
    const jt = await junk.locator('main').innerText()
    check('a text file renamed .mp4 is rejected', /not a video|not an? (MP4|WebM)|does not look like|not a readable|content/i.test(jt) && (await junk.locator('.file-list li, .file-item').count()) === 0 || (await junk.locator('.run-button').getAttribute('aria-disabled')) === 'true', jt.slice(0, 300))
    await junk.context().close()

    const wrong = await open()
    await add(wrong, { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]) })
    check('an image is not accepted', (await wrong.locator('.file-list li, .file-item').count()) === 0)
    await wrong.context().close()
  }

  // ── 8. Larger-output safeguard ───────────────────────────────────────
  {
    const page = await open()
    const original = await readFile(FIX('tiny-flat-320x180.mp4'))
    await add(page, FIX('tiny-flat-320x180.mp4'))
    await choose(page, 'preset', 'light')
    await compress(page)
    const text = await resultText(page)
    const kept = /Original kept/.test(text)
    check('an already tiny video is never delivered larger: either smaller, or the original is kept', kept || /Compressed/.test(text), text)
    const { name, bytes } = await download(page)
    if (kept) {
      check('when kept, the download is the untouched original', name === 'tiny-flat-320x180.mp4' && Buffer.compare(bytes, original) === 0)
      check('and no savings are claimed', /Saved 0 B \(0%\)/.test(text) && !/Compressed ·/.test(text) && /did not|larger|same size/.test(text), text)
    } else {
      check('when it is compressed, it really is smaller', bytes.length < original.length, `${bytes.length} vs ${original.length}`)
    }
    // Force a real larger result: a very high custom bitrate on a small, detailed video.
    const detailed = await readFile(FIX('h264-aac-320x180.mp4'))
    await add(page, FIX('h264-aac-320x180.mp4'))
    await choose(page, 'preset', 'custom')
    await field(page, 'customBitrate').locator('input').fill('40000')
    await compress(page)
    const bigText = await resultText(page)
    const big = await download(page)
    check('a re-encode that came out larger is not called compressed', /Original kept/.test(bigText) && !/Compressed/.test(await page.locator('.output-status').first().innerText()), bigText)
    check('the download is the untouched original, under its own name', big.name === 'h264-aac-320x180.mp4' && Buffer.compare(big.bytes, detailed) === 0, `${big.name} ${big.bytes.length} vs ${detailed.length}`)
    check('it says it was larger and claims no savings', /larger, so the original was kept/.test(bigText) && /Saved 0 B \(0%\)/.test(bigText) && !/% smaller/.test(bigText), bigText)
    console.log(`  note: tiny-flat sample result: ${kept ? 'original kept' : 'compressed'} (${original.length} → ${bytes.length} bytes)`)
    await page.context().close()
  }

  // ── 9. Cancel during real processing, then work again ───────────────
  {
    const sample = await generateSample(browser, site, scratch, { name: 'gen-1080p', width: 1920, height: 1080, seconds: 12, fps: 30, bitrate: 20_000_000 })
    console.log(`  note: generated 1080p 12 s sample: ${(sample.bytes / 1e6).toFixed(1)} MB in ${(sample.ms / 1000).toFixed(1)} s`)
    const page = await open()
    await add(page, sample.path)
    check('a generated 1080p video is described', /1920×1080/.test(await page.locator('.file-list').innerText()))
    await page.locator('.run-button').click()
    await page.waitForFunction(() => { const p = document.querySelector('progress, [role=progressbar]'); const v = p && (p.value ?? Number(p.getAttribute('aria-valuenow'))); return v > 0 }, null, { timeout: 60000 }).catch(() => {})
    const midway = await page.locator('.progress-row, [role=progressbar]').first().innerText().catch(() => '')
    const cancelButton = page.locator('.cancel-button, button:has-text("Cancel")').first()
    check('while running: Compress is disabled and Cancel is shown', (await page.locator('.run-button').getAttribute('aria-disabled')) === 'true' && (await cancelButton.isVisible()))
    await cancelButton.click()
    await page.waitForTimeout(600)
    check('cancelling mid-way produces no result', await page.locator('.results').isHidden())
    check('and says so', /cancelled/i.test(await alerts(page)), await alerts(page))
    check('Compress is available again', (await page.locator('.run-button').getAttribute('aria-disabled')) === 'false')
    // A second job right after a cancel works, and the first one left nothing behind.
    await choose(page, 'resolution', '480')
    await compress(page)
    check('compressing again after a cancel works', /Compressed/.test(await resultText(page)))
    const out = await download(page)
    const play = await probePlayback(page, out.bytes, 'video/mp4')
    check('and the file is valid at 854×480', play.width === 854 && play.height === 480 && play.notBlank, JSON.stringify(play))
    console.log(`  note: progress text while running: "${midway.replace(/\s+/g, ' ').trim()}"`)
    await page.context().close()
  }

  // ── 10. Responsive layout and accessibility ──────────────────────────
  for (const [label, viewport] of Object.entries({ mobile: VIEWPORTS.mobile, desktop: VIEWPORTS.desktop })) {
    const page = await open({ viewport })
    await add(page, FIX('h264-aac-1280x720.mp4'))
    await compress(page)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    check(`${label}: no horizontal scrolling with results shown`, overflow <= 0, `overflow ${overflow}px`)
    const videos = await page.locator('.output-item video').evaluateAll((v) => v.map((x) => Math.round(x.getBoundingClientRect().width)))
    check(`${label}: both videos are wide enough to see`, videos.length === 2 && videos.every((w) => w >= 140), videos.join())
    await page.evaluate(axeSource)
    const violations = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target}`))
    check(`axe: ${label} with results`, violations.length === 0, violations.join('; '))
    await page.context().close()
  }
  {
    const page = await open({ colorScheme: 'dark' })
    await add(page, FIX('h264-aac-320x180.mp4'))
    await compress(page)
    await page.evaluate(axeSource)
    const violations = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target}`))
    check('axe: dark mode with results', violations.length === 0, violations.join('; '))
    await page.context().close()
  }

  await browser.close()
  await site.close()
  exitCode = report('Video Compressor browser tests')
} catch (error) {
  console.error(error)
} finally {
  if (scratch) await rm(scratch, { recursive: true, force: true })
}
process.exit(exitCode)
