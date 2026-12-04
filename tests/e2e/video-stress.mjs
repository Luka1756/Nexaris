// Stress test for the Video Compressor: a synthetic 20-second 4K video, then repeated jobs.
//
// What it does (all in Chrome, against the production build, through the real page):
//   1. Generates a 20 s, 3840x2160, 30 fps H.264 + Opus MP4 inside the browser (nothing is stored in the repo).
//   2. Loads the tool and measures how long the engine takes to load.
//   3. Compresses it to 1080p and checks the downloaded file really plays at 1920x1080, ~20 s, with audio.
//   4. Starts it again and cancels part way; checks it stops promptly and leaves no result.
//   5. Compresses it again, to show the tool still works after a cancel.
//   6. Runs repeated sequential jobs on smaller videos and records memory after each, to see whether it settles or keeps growing.
//
// It prints measurements. It asserts that outputs are valid, that cancel works, and that repeated jobs do not grow the
// JS heap without bound. It makes no claim about browser-level memory beyond what it measures (JS heap through the
// DevTools protocol, and total Chrome RSS from `ps` on Linux/macOS; RSS is skipped on Windows).
//
// Run:  npm run test:stress     (builds first)   or   npm run build && node tests/e2e/video-stress.mjs
// Options (environment): STRESS_SECONDS (default 20), STRESS_REPEATS (default 12)

import { execSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEWPORTS, createRecorder, launchBrowser, newPage } from './harness.mjs'
import { generateSample, probePlayback, serveWithKit, sniffCodecs } from './video-kit.mjs'

// Generated samples carry Opus audio in MP4. Where the browser cannot encode AAC the tool blocks that until the user
// chooses, so the stress runs make the explicit "keep it as it is" choice. The 720p fixture has AAC and needs nothing.
const allowKeptAudio = async (page) => {
  if ((await page.locator('.run-button').getAttribute('aria-disabled')) !== 'true') return
  const values = await page.locator('[data-field=audio] option').evaluateAll((o) => o.map((x) => x.value))
  if (values.includes('copy-anyway')) await page.selectOption('[data-field=audio] select', 'copy-anyway')
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DIST = path.join(ROOT, 'dist')
const SECONDS = Number(process.env.STRESS_SECONDS ?? 20)
const REPEATS = Number(process.env.STRESS_REPEATS ?? 12)
const { check, report } = createRecorder()
const mb = (bytes) => Math.round(bytes / 1048576)
const sec = (ms) => (ms / 1000).toFixed(1)
let exitCode = 1
let scratch

// Total resident memory of every Chrome process, in MB (Linux and macOS only).
const rssMB = () => {
  if (process.platform === 'win32') return null
  try { return Math.round(Number(execSync("ps -eo rss,args | grep -i '[c]hrom' | awk '{s+=$1} END {print s+0}'").toString().trim()) / 1024) } catch { return null }
}

try {
  scratch = await mkdtemp(path.join(tmpdir(), 'nexaris-stress-'))
  const site = await serveWithKit(DIST, scratch)
  const browser = await launchBrowser()

  // ── 1. The 4K sample ─────────────────────────────────────────────
  const sample = await generateSample(browser, site, scratch, { name: 'stress-4k', width: 3840, height: 2160, seconds: SECONDS, fps: 30, bitrate: 40_000_000 })
  console.log(`4K sample: ${SECONDS} s, 3840x2160, ${mb(sample.bytes)} MB, generated in ${sec(sample.ms)} s`)
  check('the 4K sample was generated', sample.saved && sample.bytes > 10_000_000, JSON.stringify(sample))
  const small = await generateSample(browser, site, scratch, { name: 'stress-1080p', width: 1920, height: 1080, seconds: 10, fps: 30, bitrate: 12_000_000 })

  // ── 2. Engine loading ────────────────────────────────────────────
  const context = await browser.newContext({ viewport: VIEWPORTS.desktop, acceptDownloads: true })
  const page = await newPage(context)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Runtime.enable')
  const gc = async () => { await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(150) }
  const heapMB = async () => mb((await cdp.send('Runtime.getHeapUsage')).usedSize)
  const startedLoad = Date.now()
  await page.goto(`${site.url}/tools/video-compressor/`)
  await page.waitForSelector('.dropzone-input', { state: 'attached', timeout: 60000 })
  const loadMs = Date.now() - startedLoad
  const chunk = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js')).sort((a, b) => b.decodedBodySize - a.decodedBodySize)[0])
  console.log(`Engine load: page ready in ${loadMs} ms (local server); engine chunk ${Math.round(chunk.decodedBodySize / 1024)} kB decoded, ${Math.round(chunk.transferSize / 1024)} kB transferred, fetch+parse ${Math.round(chunk.responseEnd - chunk.startTime)} ms`)
  check('the engine chunk is a separate download', chunk.decodedBodySize > 500_000)

  // Samples heap and RSS while a job runs, and reports the peaks.
  const watch = () => {
    let peakHeap = 0
    let peakRss = 0
    let stopped = false
    const loop = (async () => {
      while (!stopped) {
        peakHeap = Math.max(peakHeap, await heapMB().catch(() => 0))
        peakRss = Math.max(peakRss, rssMB() ?? 0)
        await new Promise((r) => setTimeout(r, 250))
      }
    })()
    return async () => { stopped = true; await loop; return { peakHeap, peakRss } }
  }
  const results = () => page.locator('.results').innerText()

  // ── 3. Compress the 4K video to 1080p ────────────────────────────
  await gc()
  const heapBefore = await heapMB()
  const rssBefore = rssMB()
  await page.setInputFiles('.dropzone-input', sample.path)
  await page.waitForTimeout(1500)
  const info = await page.locator('.file-list').innerText()
  check('the 4K video is described (3840×2160, 0:20)', /3840×2160/.test(info) && /0:2\d|0:19/.test(info), info)
  check('smaller sizes include 1080p', (await page.locator('[data-field=resolution] option').evaluateAll((o) => o.map((x) => x.value))).includes('1080'))
  await page.selectOption('[data-field=resolution] select', '1080')
  await allowKeptAudio(page)
  const stop1 = watch()
  const t1 = Date.now()
  await page.locator('.run-button').click()
  await page.waitForSelector('.results:not([hidden])', { timeout: 600000 })
  const compressMs = Date.now() - t1
  const peaks1 = await stop1()
  const text = await results()
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.output-item .button').first().click()])
  const savedAt = path.join(scratch, 'out-4k.mp4')
  await dl.saveAs(savedAt)
  const out = await readFile(savedAt)
  const codecs = sniffCodecs(out)
  const play = await probePlayback(page, out, 'video/mp4')
  console.log(`4K → 1080p: ${mb(sample.bytes)} MB → ${(out.length / 1048576).toFixed(1)} MB in ${sec(compressMs)} s (${(SECONDS / (compressMs / 1000)).toFixed(2)}x real time); JS heap before ${heapBefore} MB, peak ${peaks1.peakHeap} MB; Chrome RSS before ${rssBefore ?? 'n/a'} MB, peak ${peaks1.peakRss || 'n/a'} MB`)
  console.log(`  result text: ${text.replace(/\s+/g, ' ').slice(0, 330)}`)
  check('4K job reports Compressed', /Compressed/.test(text), text)
  check('output is H.264 with audio', codecs.container === 'mp4' && codecs.h264 && (codecs.opus || codecs.aac), JSON.stringify(codecs))
  check('output plays at 1920×1080, about 20 s, not blank', play.width === 1920 && play.height === 1080 && Math.abs(play.duration - SECONDS) < 1 && play.notBlank, JSON.stringify(play))
  check('output is smaller than the input', out.length < sample.bytes)
  await gc()
  const heapAfter1 = await heapMB()
  const rssAfter1 = rssMB()
  console.log(`  after job + GC: JS heap ${heapAfter1} MB; Chrome RSS ${rssAfter1 ?? 'n/a'} MB`)

  // ── 4. Cancel during the 4K job ──────────────────────────────────
  await page.locator('.run-button').click() // the results are still showing; run again
  await page.waitForFunction(() => { const p = document.querySelector('progress'); return p && p.value > 0.05 }, null, { timeout: 300000 })
  const progressAtCancel = await page.evaluate(() => document.querySelector('progress').value)
  const tc = Date.now()
  await page.locator('button:has-text("Cancel")').first().click()
  await page.waitForFunction(() => document.querySelector('.run-button')?.getAttribute('aria-disabled') === 'false', null, { timeout: 30000 })
  const cancelMs = Date.now() - tc
  console.log(`Cancel: at ${(progressAtCancel * 100).toFixed(0)}% progress, the page was ready again ${cancelMs} ms after pressing Cancel`)
  check('cancel stops the 4K job promptly (under 5 s)', cancelMs < 5000, `${cancelMs} ms`)
  check('cancelling produced no result', await page.locator('.results').isHidden())
  check('cancel was reported', /cancelled/i.test(await page.locator('.callout').allInnerTexts().then((t) => t.join(' '))))
  await page.waitForTimeout(1500)
  await gc()
  const heapAfterCancel = await heapMB()
  const rssAfterCancel = rssMB()
  console.log(`  after cancel + GC: JS heap ${heapAfterCancel} MB; Chrome RSS ${rssAfterCancel ?? 'n/a'} MB`)
  check('JS heap after cancel is back near where it was after a normal job', heapAfterCancel <= heapAfter1 + 40, `${heapAfterCancel} vs ${heapAfter1}`)

  // ── 5. Again after the cancel ─────────────────────────────────────
  const t2 = Date.now()
  await page.locator('.run-button').click()
  await page.waitForSelector('.results:not([hidden])', { timeout: 600000 })
  const again = Date.now() - t2
  await gc()
  const heapAfter2 = await heapMB()
  console.log(`4K again after cancel: ${sec(again)} s; JS heap after GC ${heapAfter2} MB; Chrome RSS ${rssMB() ?? 'n/a'} MB`)
  check('a 4K job after a cancel still works', /Compressed/.test(await results()))

  // ── 6. Repeated sequential jobs on smaller videos ────────────────
  const runs = []
  const jobs = [
    { label: '720p 3 s', file: path.join(ROOT, 'tests/fixtures/video/h264-aac-1280x720.mp4'), count: REPEATS },
    { label: '1080p 10 s', file: small.path, count: Math.max(4, Math.floor(REPEATS / 2)) },
  ]
  for (const job of jobs) {
    await page.setInputFiles('.dropzone-input', job.file)
    await page.waitForTimeout(900)
    await page.selectOption('[data-field=resolution] select', 'original')
    await allowKeptAudio(page)
    const series = []
    for (let i = 1; i <= job.count; i++) {
      const t = Date.now()
      await page.locator('.run-button').click()
      await page.waitForSelector('.results:not([hidden])', { timeout: 300000 })
      const ms = Date.now() - t
      const ok = /Compressed|Original kept/.test(await results())
      await gc()
      series.push({ i, ms, ok, heap: await heapMB(), rss: rssMB() })
    }
    runs.push({ ...job, series })
    console.log(`Repeated ${job.count}× ${job.label}:`)
    console.log('  run  time(s)  JS heap after GC (MB)  Chrome RSS (MB)')
    for (const s of series) console.log(`  ${String(s.i).padStart(3)}  ${sec(s.ms).padStart(6)}  ${String(s.heap).padStart(20)}  ${String(s.rss ?? 'n/a').padStart(15)}`)
    check(`all ${job.count} ${job.label} jobs succeeded`, series.every((s) => s.ok))
    const third = Math.max(1, Math.floor(series.length / 3))
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
    const early = mean(series.slice(0, third).map((s) => s.heap))
    const late = mean(series.slice(-third).map((s) => s.heap))
    console.log(`  JS heap, mean of first third ${early.toFixed(0)} MB, last third ${late.toFixed(0)} MB`)
    check(`JS heap does not keep growing across ${job.count} ${job.label} jobs (last third within 30 MB of first third)`, late - early <= 30, `${early.toFixed(0)} → ${late.toFixed(0)} MB`)
  }
  check('no console errors during the whole run', page.errors.length === 0, page.errors.slice(0, 3).join('; '))

  await browser.close()
  await site.close()
  exitCode = report('Video Compressor stress test')
} catch (error) {
  console.error(error)
} finally {
  if (scratch) await rm(scratch, { recursive: true, force: true })
}
process.exit(exitCode)
