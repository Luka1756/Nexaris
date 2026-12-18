import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { test } from 'node:test'

const read = (file) => readFile(new URL(`../${file}`, import.meta.url))
const html = (await read('index.html')).toString()
const manifest = JSON.parse((await read('public/site.webmanifest')).toString())

const pngSize = async (file) => {
  const b = await read(file)
  assert.equal(b.subarray(1, 4).toString(), 'PNG', `${file} is a PNG`)
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

test('every icon file referenced by index.html or the manifest exists', async () => {
  const hrefs = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*href="\/([^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(hrefs.sort(), ['apple-touch-icon.png', 'favicon.ico', 'favicon.svg', 'site.webmanifest'])
  for (const file of [...hrefs, ...manifest.icons.map((i) => i.src.slice(1))]) assert.ok((await stat(new URL(`../public/${file}`, import.meta.url))).size > 0, file)
})

test('PNG icons have the sizes they claim', async () => {
  assert.deepEqual(await pngSize('public/apple-touch-icon.png'), [180, 180])
  for (const icon of manifest.icons) assert.deepEqual(await pngSize(`public${icon.src}`), icon.sizes.split('x').map(Number), icon.src)
})

test('favicon.ico holds 16, 32 and 48 px images', async () => {
  const b = await read('public/favicon.ico')
  assert.equal(b.readUInt16LE(2), 1)
  const count = b.readUInt16LE(4)
  const sizes = Array.from({ length: count }, (_, i) => b[6 + i * 16] || 256).sort((x, y) => x - y)
  assert.deepEqual(sizes, [16, 32, 48])
})

test('the favicon uses the approved identity and none of the old plum or pear', async () => {
  const svg = (await read('public/favicon.svg')).toString().toLowerCase()
  for (const colour of ['#0b0a10', '#9166ff', '#c4b5fd']) assert.ok(svg.includes(colour), colour)
  for (const old of ['#21172f', '#b69ae8', '#d5f078']) assert.ok(!svg.includes(old), old)
  assert.equal(manifest.theme_color, '#0b0a10')
})
