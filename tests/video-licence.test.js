import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Line endings differ between checkouts (Git on Windows may convert LF to CRLF), so compare with LF only.
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const pkg = JSON.parse(read('../package.json'))
const licence = read('../public/licenses/mediabunny.txt')

test('licence file: names Mediabunny, its MPL-2.0 licence and where to get the source', () => {
  assert.match(licence, /Mediabunny/)
  assert.match(licence, /Mozilla Public License/)
  assert.match(licence, /github\.com\/Vanilagy\/mediabunny/)
})

test('licence file: matches the installed Mediabunny licence text exactly', () => {
  const installed = read('../node_modules/mediabunny/LICENSE')
  assert.ok(licence.includes(installed.trim()), 'the published file contains the package LICENSE verbatim')
})

test('licence file: states the Mediabunny version that package.json depends on', () => {
  const declared = pkg.dependencies.mediabunny.replace(/^[^\d]*/, '')
  assert.ok(licence.includes(declared), `licence notice mentions ${declared}`)
})

test('footer: links to the licences page, which carries the Mediabunny notice and links its text file', () => {
  const footer = read('../src/components/footer.js')
  assert.match(footer, /href: '\/licenses\/'/)
  const data = read('../src/licenses.js')
  assert.match(data, /id: 'mediabunny'/)
  assert.match(data, /file: '\/licenses\/mediabunny\.txt'/)
  assert.match(data, /source: 'https:\/\/github\.com\/Vanilagy\/mediabunny'/)
})
