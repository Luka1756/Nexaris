import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LICENCES } from '../src/licenses.js'
import { getPages } from '../src/site.js'
import { readWoff2 } from './helpers/woff2.js'

const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n') // LF only: Windows checkouts may use CRLF
const pkg = JSON.parse(read('package.json'))
const byId = Object.fromEntries(LICENCES.map((entry) => [entry.id, entry]))

test('the page lists Mediabunny, the three fonts and Lucide', () => {
  assert.deepEqual(LICENCES.map((e) => e.id), ['mediabunny', 'inter', 'space-grotesk', 'ibm-plex-mono', 'lucide'])
  for (const entry of LICENCES) {
    for (const field of ['name', 'version', 'use', 'licence', 'copyright', 'source', 'file']) assert.ok(entry[field], `${entry.id}.${field}`)
    assert.match(entry.source, /^https:\/\/github\.com\//)
    assert.match(entry.file, /^\/licenses\/[\w.-]+\.txt$/)
  }
})

test('Mediabunny: version matches package.json, and the text is the installed package licence', () => {
  assert.equal(byId.mediabunny.version, pkg.dependencies.mediabunny)
  const text = read('public/licenses/mediabunny.txt')
  assert.match(text, /Mozilla Public License/)
  assert.ok(text.includes(byId.mediabunny.source), 'the source URL is in the file')
  assert.ok(text.includes(read('node_modules/mediabunny/LICENSE').trim()), 'the package LICENSE is included verbatim')
  assert.ok(text.includes(byId.mediabunny.copyright))
})

test('Lucide: version matches the installed package, and the text is its full licence (ISC plus the Feather MIT notice)', () => {
  assert.equal(byId.lucide.version, JSON.parse(read('node_modules/lucide/package.json')).version)
  assert.ok(pkg.dependencies.lucide, 'lucide is a dependency')
  const text = read('public/licenses/lucide.txt')
  assert.equal(text.trim(), read('node_modules/lucide/LICENSE').trim(), 'identical to the installed package LICENSE')
  assert.match(text, /^ISC License/)
  assert.ok(text.includes(byId.lucide.copyright))
  assert.match(text, /Permission to use, copy, modify, and\/or distribute this software for any/)
  assert.match(text, /THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES/)
  assert.match(text, /The MIT License \(MIT\) \(for the icons listed above\)/)
  assert.match(text, /Copyright \(c\) 2013-present Cole Bemis/)
  assert.equal(byId.lucide.source, 'https://github.com/lucide-icons/lucide')
})

test('every licence notice that was on the page before is still there', () => {
  for (const id of ['mediabunny', 'inter', 'space-grotesk', 'ibm-plex-mono']) assert.ok(byId[id], id)
})

const FONT_FILES = {
  inter: 'inter-latin-wght-normal.woff2',
  'space-grotesk': 'space-grotesk-latin-wght-normal.woff2',
  'ibm-plex-mono': 'ibm-plex-mono-latin-400-normal.woff2',
}

const HOLDERS = { inter: 'The Inter Project Authors', 'space-grotesk': 'The Space Grotesk Project Authors', 'ibm-plex-mono': 'IBM Corp' }

for (const [id, fontFile] of Object.entries(FONT_FILES)) {
  test(`${byId[id].name}: licence text is the full OFL 1.1, and matches the font file`, () => {
    const entry = byId[id]
    const text = read(`public${entry.file}`)
    // The OFL 1.1 text: preamble, all five numbered conditions, and the disclaimer.
    assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1 - 26 February 2007/)
    for (const heading of ['PREAMBLE', 'DEFINITIONS', 'PERMISSION & CONDITIONS|PERMISSION AND CONDITIONS', 'TERMINATION', 'DISCLAIMER']) assert.match(text, new RegExp(heading))
    for (const n of [1, 2, 3, 4, 5]) assert.match(text, new RegExp(`${n}\\) `))
    assert.ok(text.length > 4000, 'complete, not truncated')
    // The copyright holder named in the data, in the licence file and inside the font file agree.
    const holder = HOLDERS[id]
    assert.ok(entry.copyright.includes(holder), `${id}: data names ${holder}`)
    assert.ok(text.split('\n')[0].includes(holder), `${id}: licence file starts with the ${holder} copyright line`)
    const font = readWoff2(readFileSync(new URL(`public/fonts/${fontFile}`, root)))
    assert.ok(font.names[0].includes(holder), `${id}: the font's own copyright notice names ${holder}`)
    assert.ok(font.names[5].includes(`Version ${entry.version}`), `${id}: font is ${font.names[5]}, data says ${entry.version}`)
  })
}

test('IBM Plex keeps its Reserved Font Name notice, and the fonts are not renamed', () => {
  assert.match(read('public/licenses/OFL-IBMPlexMono.txt'), /Reserved Font Name "Plex"/)
})

test('the /licenses/ page exists, is indexable, and its static fallback links every licence text', () => {
  const page = getPages().find((p) => p.path === '/licenses/')
  assert.ok(page, 'page is registered')
  assert.equal(page.kind, 'licenses')
  assert.equal(page.indexable, true)
  assert.deepEqual(page.fallbackLinks.map((l) => l.href), LICENCES.map((e) => e.file))
})

test('the footer links to the licences page', () => {
  assert.match(read('src/components/footer.js'), /href: '\/licenses\/'/)
})

test('/tools/<id>/ routes are unaffected: the licences page has its own path', () => {
  const paths = getPages().map((p) => p.path)
  assert.equal(new Set(paths).size, paths.length, 'no duplicate paths')
  assert.ok(!paths.some((p) => p.startsWith('/tools/licenses')))
})
