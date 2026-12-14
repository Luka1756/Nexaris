import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { readWoff2 } from './helpers/woff2.js'

const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const fontsCss = read('src/styles/fonts.css')
const fontDir = new URL('public/fonts/', root)
const files = readdirSync(fontDir)

// Characters the site actually shows: ASCII, Latin-1, and the punctuation used in copy and results.
const NEEDED = [...Array(0x5f).keys()].map((i) => i + 0x20).concat([...Array(0x60).keys()].map((i) => i + 0xa0)).filter((c) => c !== 0xad)
const PUNCTUATION = [0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2026, 0x2022, 0x2212, 0xd7, 0xb7]

test('exactly the three approved font files ship, as WOFF2', () => {
  assert.deepEqual([...files].sort(), ['ibm-plex-mono-latin-400-normal.woff2', 'inter-latin-wght-normal.woff2', 'space-grotesk-latin-wght-normal.woff2'])
  for (const file of files) assert.equal(readFileSync(new URL(file, fontDir)).toString('latin1', 0, 4), 'wOF2', file)
})

test('font payload stays lean (measured: 73,074 bytes in total)', () => {
  const sizes = Object.fromEntries(files.map((f) => [f, statSync(new URL(f, fontDir)).size]))
  assert.ok(sizes['inter-latin-wght-normal.woff2'] < 40_000, JSON.stringify(sizes))
  assert.ok(sizes['space-grotesk-latin-wght-normal.woff2'] < 30_000, JSON.stringify(sizes))
  assert.ok(sizes['ibm-plex-mono-latin-400-normal.woff2'] < 20_000, JSON.stringify(sizes))
  assert.ok(Object.values(sizes).reduce((a, b) => a + b, 0) < 80_000, 'total under 80 kB (the homepage budget, now that IBM Plex Mono loads there too)')
})

test('every font is the expected family and covers the Latin characters the site shows', () => {
  const expected = {
    'inter-latin-wght-normal.woff2': 'Inter',
    'space-grotesk-latin-wght-normal.woff2': 'Space Grotesk',
    'ibm-plex-mono-latin-400-normal.woff2': 'IBM Plex Mono',
  }
  for (const [file, family] of Object.entries(expected)) {
    const font = readWoff2(readFileSync(new URL(file, fontDir)))
    assert.ok(font.names[1].startsWith(family), `${file} is ${font.names[1]}`)
    const missing = [...NEEDED, ...PUNCTUATION].filter((c) => !font.codepoints.has(c)).map((c) => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`)
    assert.deepEqual(missing, [], `${file} lacks characters`)
    assert.ok(font.codepoints.size < 300, `${file} is a Latin subset (${font.codepoints.size} code points)`)
  }
})

test('@font-face rules point at files that exist, from this site only', () => {
  const urls = [...fontsCss.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1])
  assert.equal(urls.length, 3)
  for (const url of urls) {
    assert.match(url, /^\/fonts\/[\w.-]+\.woff2$/, `${url} must be a same-site path`)
    assert.ok(existsSync(new URL(`public${url}`, root)), `${url} is missing from public/`)
  }
  assert.doesNotMatch(fontsCss, /https?:|\/\/fonts\./)
  assert.equal([...fontsCss.matchAll(/font-display:\s*swap/g)].length, 3, 'every face uses font-display: swap')
})

test('no stylesheet or page loads fonts from another site', () => {
  const sources = ['src/styles/fonts.css', 'src/styles/tokens.css', 'src/styles/base.css', 'index.html', 'build/pages-plugin.js']
  for (const path of sources) assert.doesNotMatch(read(path), /fonts\.googleapis|fonts\.gstatic|use\.typekit|cdn\./i, path)
})

test('the font stacks name the approved families and keep system fallbacks', () => {
  const tokens = read('src/styles/tokens.css')
  assert.match(tokens, /--font-display:\s*'Space Grotesk',\s*system-ui/)
  assert.match(tokens, /--font-sans:\s*'Inter',\s*system-ui/)
  assert.match(tokens, /--font-mono:\s*'IBM Plex Mono',\s*ui-monospace/)
})

test('only the display and text faces are preloaded; the monospace face is not', () => {
  const plugin = read('build/pages-plugin.js')
  const preloaded = plugin.match(/PRELOADED_FONTS = \[([^\]]+)\]/)[1]
  assert.match(preloaded, /inter-latin-wght-normal\.woff2/)
  assert.match(preloaded, /space-grotesk-latin-wght-normal\.woff2/)
  assert.doesNotMatch(preloaded, /plex/i)
  for (const name of preloaded.match(/[\w-]+\.woff2/g)) assert.ok(files.includes(name), `${name} must exist`)
})
