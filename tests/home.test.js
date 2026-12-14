import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { CATEGORIES, TOOLS, getPopularTools, isAvailable } from '../src/tools/registry.js'

const home = await readFile(new URL('../src/pages/home.js', import.meta.url), 'utf8')

test('the homepage source never renders a catalogue count', () => {
  assert.doesNotMatch(home, /TOOLS\.length|tools\.length\s*}|availableCount|category-count|across three categories|tools ·/)
})

test('the homepage is built from the registry: popular tools, categories and an available featured tool', () => {
  assert.match(home, /getPopularTools\(\)/)
  assert.match(home, /CATEGORIES\.map/)
  assert.ok(getPopularTools().some(isAvailable), 'there must be an available popular tool to feature')
  assert.equal(CATEGORIES.length, 3)
})

test('the homepage links View all to the tools directory and uses no external URLs', () => {
  assert.match(home, /href: '\/tools\/'/)
  // The SVG namespace is an identifier for createElementNS, not a network request.
  assert.doesNotMatch(home.replace('http://www.w3.org/2000/svg', ''), /https?:\/\//)
})

// Requirement change (Phase 3 revision): the old test kept Plex Mono off the homepage. The revised design uses it
// for format chips and search suggestions, so the rule is now that it is used only through the font token.
test('the homepage uses IBM Plex Mono only through the --font-mono token, for formats and suggestions', async () => {
  const css = (await readFile(new URL('../src/styles/home.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '')
  assert.match(css, /var\(--font-mono\)/)
  assert.doesNotMatch(css, /IBM Plex|font-family:\s*['"]/)
})

test('every available tool lists the formats it works with, and unbuilt tools list none', () => {
  for (const tool of TOOLS) {
    if (isAvailable(tool)) {
      assert.ok(Array.isArray(tool.formats) && tool.formats.length > 0, `${tool.id} needs formats`)
      assert.ok(tool.formats.every((f) => typeof f === 'string' && f.trim() === f && f.length > 0), `${tool.id} formats are plain labels`)
    } else assert.equal(tool.formats, undefined, `${tool.id} is not built, so it lists no formats`)
  }
})
