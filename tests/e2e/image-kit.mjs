// Shared helpers for browser tests of the image tools: making test images with the browser, decoding results
// with the browser, opening a tool page, adding files, running, downloading and checking accessibility.
//
//   const kit = await createImageKit({ browser, site, scratch, check, toolUrl, toolReadySelector })
//
// `check(name, ok, detail)` is the recorder from harness.mjs. Every request that leaves the test site is
// collected in `kit.external` so a test can assert that files stay in the browser.

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { VIEWPORTS, axeSource, newPage } from './harness.mjs'
import { sniffBytes } from '../../src/utils/files.js'

export async function createImageKit({ browser, site, scratch, check, toolUrl, toolReadySelector = '.file-workflow' }) {
  const TOOL = toolUrl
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
    await page.waitForSelector(toolReadySelector)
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

  return { helper, makeImage, decode, typeOf, browserCan, external, open, file, add, choose, convert, download, row, axe }
}
