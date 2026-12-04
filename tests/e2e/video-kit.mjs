// Shared helpers for the Video Compressor browser tests: a local server (the built site, plus the
// video library for the sample generator, plus an upload endpoint), and a generator that makes test
// videos inside Chrome, so no video files or FFmpeg are needed for the heavy samples.

import http from 'node:http'
import { createReadStream } from 'node:fs'
import { appendFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const MEDIABUNNY = path.join(ROOT, 'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.xml': 'application/xml', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' }

const GENERATOR_PAGE = `<!doctype html><meta charset=utf-8><script type="module">
import { Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioBufferSource } from '/__lib/mediabunny.min.mjs'
// Makes a synthetic H.264 + Opus MP4 of moving shapes over a gradient with a little noise, so it is not trivially compressible.
window.makeVideo = async ({ width, height, seconds, fps = 30, bitrate, audio = true, name }) => {
  const canvas = new OffscreenCanvas(width, height)
  const g = canvas.getContext('2d')
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate })
  output.addVideoTrack(video, { frameRate: fps })
  let sound = null
  if (audio) { sound = new AudioBufferSource({ codec: 'opus', bitrate: 96000 }); output.addAudioTrack(sound) }
  await output.start()
  const frames = Math.round(seconds * fps)
  const started = performance.now()
  for (let i = 0; i < frames; i++) {
    const t = i / fps
    const grad = g.createLinearGradient(0, 0, width, height)
    grad.addColorStop(0, 'hsl(' + ((t * 30) % 360) + ' 70% 40%)')
    grad.addColorStop(1, 'hsl(' + ((t * 30 + 120) % 360) + ' 70% 25%)')
    g.fillStyle = grad
    g.fillRect(0, 0, width, height)
    for (let k = 0; k < 14; k++) {
      g.fillStyle = 'hsla(' + ((k * 40 + t * 90) % 360) + ' 80% 60% / 0.8)'
      const x = ((Math.sin(t * (0.6 + k * 0.17) + k) + 1) / 2) * width
      const y = ((Math.cos(t * (0.5 + k * 0.13) + k * 2) + 1) / 2) * height
      g.beginPath(); g.arc(x, y, Math.min(width, height) * (0.04 + (k % 4) * 0.015), 0, Math.PI * 2); g.fill()
    }
    for (let n = 0; n < 400; n++) { g.fillStyle = 'rgba(255,255,255,' + Math.random() * 0.35 + ')'; g.fillRect(Math.random() * width, Math.random() * height, 3 + Math.random() * 6, 3 + Math.random() * 6) }
    await video.add(t, 1 / fps)
  }
  if (sound) {
    const ctx = new OfflineAudioContext(2, 48000 * seconds, 48000)
    const osc = ctx.createOscillator(); osc.frequency.value = 330
    const gain = ctx.createGain(); gain.gain.value = 0.2
    osc.connect(gain).connect(ctx.destination); osc.start()
    await sound.add(await ctx.startRendering())
  }
  await output.finalize()
  const bytes = output.target.buffer
  // Sent in parts: one request with the whole file would make the test driver's own messages enormous.
  const PART = 4 * 1024 * 1024
  let ok = true
  for (let at = 0; at < bytes.byteLength; at += PART) {
    const response = await fetch('/__save/' + name + '?at=' + at, { method: 'POST', body: bytes.slice(at, at + PART) })
    ok = ok && response.ok
  }
  return { bytes: bytes.byteLength, ms: Math.round(performance.now() - started), saved: ok }
}
window.ready = true
</script>`

/** Serves dist/ plus the generator page. `saved` is the folder that uploaded samples are written to. */
export async function serveWithKit(dist, saved) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      if (url.pathname === '/__gen.html') return void res.writeHead(200, { 'content-type': 'text/html' }).end(GENERATOR_PAGE)
      if (url.pathname === '/__lib/mediabunny.min.mjs') return void createReadStream(MEDIABUNNY).pipe(res.writeHead(200, { 'content-type': 'text/javascript' }))
      if (req.method === 'POST' && url.pathname.startsWith('/__save/')) {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const target = path.join(saved, path.basename(url.pathname))
        if (url.searchParams.get('at') === '0') await writeFile(target, Buffer.concat(chunks))
        else await appendFile(target, Buffer.concat(chunks))
        return void res.writeHead(200).end('ok')
      }
      let file = path.join(dist, decodeURIComponent(url.pathname))
      if (!file.startsWith(dist)) return void res.writeHead(403).end()
      let info = await stat(file).catch(() => null)
      if (info?.isDirectory()) { file = path.join(file, 'index.html'); info = await stat(file).catch(() => null) }
      if (!info) return void res.writeHead(404).end('not found')
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-length': info.size })
      createReadStream(file).pipe(res)
    } catch (error) {
      res.writeHead(500).end(String(error))
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) }
}

/** Makes a sample inside Chrome and returns { path, bytes, ms }. */
export async function generateSample(browser, site, saved, options) {
  const page = await browser.newPage()
  try {
    await page.goto(`${site.url}/__gen.html`)
    await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 })
    const name = `${options.name}.mp4`
    const result = await page.evaluate((o) => window.makeVideo({ ...o, name: `${o.name}.mp4` }), options)
    return { path: path.join(saved, name), ...result }
  } finally {
    await page.close()
  }
}

// ── Reading a produced file without trusting the app ────────────────────────────────────────────

const has = (bytes, text) => Buffer.from(bytes).includes(Buffer.from(text, 'latin1'))

/** Which codecs a downloaded file declares, found by looking for their identifiers in the container. */
export function sniffCodecs(bytes) {
  const mp4 = has(bytes.subarray(0, 64), 'ftyp')
  return {
    container: mp4 ? 'mp4' : bytes[0] === 0x1a && bytes[1] === 0x45 ? 'webm' : 'unknown',
    h264: has(bytes, 'avc1') && mp4,
    hevc: has(bytes, 'hvc1') || has(bytes, 'hev1'),
    aac: has(bytes, 'mp4a'),
    opus: mp4 ? has(bytes, 'Opus') : has(bytes, 'A_OPUS'),
    vp9: mp4 ? has(bytes, 'vp09') : has(bytes, 'V_VP9'),
    vp8: !mp4 && has(bytes, 'V_VP8'),
  }
}

/** Plays a produced file in Chrome and reports what the browser sees: size, length, and whether a frame is not blank. */
export async function probePlayback(page, bytes, type) {
  return page.evaluate(async ({ b64, type }) => {
    const bin = atob(b64)
    const data = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i)
    const url = URL.createObjectURL(new Blob([data], { type }))
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'auto'
    video.src = url
    try {
      await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error('the browser could not decode the file')); setTimeout(() => reject(new Error('timed out')), 20000) })
      video.currentTime = Math.min(1, video.duration / 2)
      await new Promise((resolve) => { video.onseeked = resolve; setTimeout(resolve, 5000) })
      const canvas = document.createElement('canvas')
      canvas.width = 64; canvas.height = 36
      const g = canvas.getContext('2d')
      g.drawImage(video, 0, 0, 64, 36)
      const px = g.getImageData(0, 0, 64, 36).data
      let min = 255, max = 0
      for (let i = 0; i < px.length; i += 4) { min = Math.min(min, px[i + 1]); max = Math.max(max, px[i + 1]) }
      return { width: video.videoWidth, height: video.videoHeight, duration: video.duration, notBlank: max - min > 10 }
    } catch (error) {
      return { error: String(error.message ?? error) }
    } finally {
      URL.revokeObjectURL(url)
    }
  }, { b64: Buffer.from(bytes).toString('base64'), type })
}
