import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { CATEGORIES, getPopularTools, isAvailable } from '../src/tools/registry.js'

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

test('the homepage links View All to the tools directory and uses no external URLs', () => {
  assert.match(home, /href: '\/tools\/'/)
  assert.doesNotMatch(home, /https?:\/\//)
})

test('the homepage keeps IBM Plex Mono out of its styles (the font is not downloaded on this page)', async () => {
  const css = await readFile(new URL('../src/styles/home.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /font-mono/)
})
