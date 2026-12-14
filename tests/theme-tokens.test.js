import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const tokensCss = read('../src/styles/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '')

// ── Reading the token blocks ─────────────────────────────────────────────────

function declarations(block) {
  const map = new Map()
  for (const match of block.matchAll(/(--[\w-]+|color-scheme)\s*:\s*([^;]+);/g)) map.set(match[1], match[2].trim())
  return map
}

// Returns the body of the first rule whose selector matches, by balancing braces.
function ruleBody(css, selector) {
  const start = css.indexOf(selector)
  assert.notEqual(start, -1, `${selector} not found in tokens.css`)
  const open = css.indexOf('{', start)
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i)
  }
  throw new Error(`unbalanced braces after ${selector}`)
}

const light = declarations(ruleBody(tokensCss, ':root {'))
const darkChosen = declarations(ruleBody(tokensCss, ":root[data-theme='dark']"))
const mediaBlock = ruleBody(tokensCss, '@media (prefers-color-scheme: dark)')
const darkSystem = declarations(ruleBody(mediaBlock, ':root:not([data-theme])'))

function resolver(overrides) {
  const all = new Map([...light, ...overrides])
  const resolve = (name, seen = []) => {
    assert.ok(all.has(name), `${name} is not defined`)
    assert.ok(!seen.includes(name), `circular token ${name}`)
    const value = all.get(name)
    const ref = value.match(/^var\((--[\w-]+)\)$/)
    return ref ? resolve(ref[1], [...seen, name]) : value
  }
  return resolve
}
const themes = { light: resolver(new Map()), dark: resolver(darkChosen) }

// ── WCAG 2 contrast ──────────────────────────────────────────────────────────

function luminance(hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/i, `expected a 6-digit hex colour, got ${hex}`)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// [foreground, background, minimum ratio, what it is]
// 4.5 for text (WCAG 1.4.3), 3 for interface boundaries, focus rings and state (1.4.11).
const PAIRS = [
  ['--text', '--bg', 4.5, 'body text'],
  ['--text', '--surface', 4.5, 'text on cards and panels'],
  ['--text', '--surface-2', 4.5, 'text on hovered areas'],
  ['--text', '--accent-soft', 4.5, 'text on the current nav item'],
  ['--text-muted', '--bg', 4.5, 'secondary text'],
  ['--text-muted', '--surface', 4.5, 'secondary text on cards'],
  ['--text-muted', '--surface-2', 4.5, 'secondary text on hovered areas'],
  ['--accent', '--bg', 4.5, 'links'],
  ['--accent', '--surface', 4.5, 'links on cards'],
  ['--accent', '--surface-2', 4.5, 'links on hovered areas'],
  ['--accent', '--accent-soft', 4.5, 'current nav item text'],
  ['--accent-hover', '--bg', 4.5, 'link hover'],
  ['--accent-hover', '--surface', 4.5, 'link hover on cards'],
  ['--on-accent', '--accent', 4.5, 'primary button text'],
  ['--on-accent', '--accent-hover', 4.5, 'primary button hover text'],
  ['--on-highlight', '--highlight', 4.5, 'text on a highlight fill'],
  ['--on-accent-2', '--accent-2', 4.5, 'text on a coral fill'],
  ['--danger', '--bg', 4.5, 'error text'],
  ['--danger', '--surface', 4.5, 'error text on cards'],
  ['--danger', '--danger-soft', 4.5, 'error callout text'],
  ['--success', '--bg', 4.5, 'success text'],
  ['--success', '--surface', 4.5, 'success text on cards'],
  ['--success', '--success-soft', 4.5, 'success callout text'],
  ['--warning', '--bg', 4.5, 'warning text'],
  ['--warning', '--surface', 4.5, 'warning text on cards'],
  ['--warning', '--warning-soft', 4.5, 'warning callout text'],
  ['--border-strong', '--bg', 3, 'input, button and toggle outlines'],
  ['--border-strong', '--surface', 3, 'outlines on cards and panels'],
  ['--focus', '--bg', 3, 'focus ring'],
  ['--focus', '--surface', 3, 'focus ring on cards'],
  ['--focus', '--surface-2', 3, 'focus ring on hovered areas'],
  ['--accent', '--bg', 3, 'selected control against the page (theme toggle, stars)'],
  ['--secondary', '--bg', 4.5, 'secondary accent text'],
  ['--secondary', '--surface', 4.5, 'secondary accent text on cards'],
  ['--secondary', '--surface-2', 4.5, 'secondary accent text on hovered areas'],
  ['--secondary', '--accent-soft', 4.5, 'secondary accent text on a tinted background'],
  ['--secondary-hover', '--bg', 4.5, 'secondary accent hover'],
  ['--secondary-hover', '--surface', 4.5, 'secondary accent hover on cards'],
]

for (const theme of ['light', 'dark']) {
  test(`contrast (${theme}): every text, control and focus pair meets WCAG`, () => {
    const resolve = themes[theme]
    const failures = []
    for (const [foreground, background, minimum, what] of PAIRS) {
      const ratio = contrast(resolve(foreground), resolve(background))
      if (ratio < minimum) failures.push(`${what}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1, needs ${minimum}:1`)
    }
    assert.deepEqual(failures, [])
  })
}

// ── Palette and theme structure ──────────────────────────────────────────────

test('the primitives are exactly the approved Nexaris palette', () => {
  const palette = {
    '--plum': '#21172f',
    '--obsidian': '#0b0a10',
    '--obsidian-raised': '#13111b',
    '--obsidian-sunken': '#1c1828',
    '--electric': '#9166ff',
    '--violet': '#7045c5',
    '--lavender': '#c4b5fd',
    '--mist': '#f0eaf6',
    '--pear': '#d5f078',
    '--coral': '#f18b79',
  }
  for (const [name, hex] of Object.entries(palette)) assert.equal(light.get(name)?.toLowerCase(), hex, name)
})

// Requirement change (redesign Phase 3 revision): Dark is near-black obsidian with an Electric Violet accent and a
// Lavender secondary, replacing Midnight Plum and a Lavender accent. Light is unchanged.
test('Light is built on Lilac Mist and Dark on Obsidian', () => {
  assert.equal(themes.light('--bg').toLowerCase(), '#f0eaf6')
  assert.equal(themes.dark('--bg').toLowerCase(), '#0b0a10')
  assert.equal(themes.dark('--surface').toLowerCase(), '#13111b')
  assert.equal(themes.dark('--surface-2').toLowerCase(), '#1c1828')
  assert.equal(themes.light('--accent').toLowerCase(), '#7045c5', 'Royal Violet carries Light')
  assert.equal(themes.dark('--accent').toLowerCase(), '#9166ff', 'Electric Violet carries Dark')
  assert.equal(themes.dark('--secondary').toLowerCase(), '#c4b5fd', 'Lavender is the secondary accent in Dark')
})

test('the System dark block and the chosen Dark block define exactly the same tokens', () => {
  assert.deepEqual([...darkSystem].sort(), [...darkChosen].sort())
})

test('both themes define every semantic token, so none falls back to the other theme by accident', () => {
  const semantic = [...light.keys()].filter((name) => name.startsWith('--') && !/^--(plum|violet|lavender|mist|pear|coral|font|text-(xs|sm|base|lg|xl|2xl|3xl|hero)|radius|space|container|gutter|duration|ease)/.test(name))
  for (const name of semantic) {
    assert.ok(light.has(name), `light is missing ${name}`)
    assert.doesNotThrow(() => themes.dark(name), `dark cannot resolve ${name}`)
  }
  // Tokens a dark theme must set itself, because the light value would be wrong there.
  for (const name of ['--bg', '--surface', '--surface-2', '--border', '--border-strong', '--text', '--text-muted', '--accent', '--accent-hover', '--accent-soft', '--on-accent', '--secondary', '--secondary-hover', '--focus', '--danger', '--danger-soft', '--success', '--success-soft', '--warning', '--warning-soft', '--shadow', '--scrim']) {
    assert.ok(darkChosen.has(name), `dark does not override ${name}`)
  }
})

test('color-scheme follows the chosen theme, so native controls match', () => {
  assert.equal(darkChosen.get('color-scheme'), 'dark')
  assert.equal(darkSystem.get('color-scheme'), 'dark')
  assert.match(read('../src/styles/tokens.css'), /:root\[data-theme='light'\]\s*\{\s*color-scheme: light;/)
})

// ── Rules that keep the palette safe to use ─────────────────────────────────

const styleFiles = readdirSync(new URL('../src/styles/', import.meta.url)).filter((f) => f.endsWith('.css') && f !== 'tokens.css')
const rules = styleFiles.flatMap((file) => {
  const css = read(`../src/styles/${file}`).replace(/\/\*[\s\S]*?\*\//g, '')
  return [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map((m) => ({ file, property: m[1], value: m[2] }))
})

test('components use semantic tokens only, never the raw palette', () => {
  const offenders = rules.filter((r) => /var\(--(plum|plum-deep|violet|lavender|mist|pear|coral)\)/.test(r.value))
  assert.deepEqual(offenders.map((r) => `${r.file}: ${r.property}: ${r.value}`), [])
})

test('Electric Pear and Soft Coral are fills only, never text, icon, border or outline colours', () => {
  const textLike = /^(color|border(-[a-z]+)*|outline(-[a-z]+)*|stroke|fill|text-decoration(-color)?|caret-color|accent-color|column-rule(-color)?)$/
  const offenders = rules.filter((r) => textLike.test(r.property) && /var\(--(highlight|accent-2)\)/.test(r.value))
  assert.deepEqual(offenders.map((r) => `${r.file}: ${r.property}: ${r.value}`), [])
})

test('no component hard-codes a colour: every colour comes from a token', () => {
  const colourProps = /^(color|background(-color)?|border(-[a-z]+)*|outline(-color)?|fill|stroke|box-shadow|text-shadow)$/
  const offenders = rules.filter((r) => colourProps.test(r.property) && /#[0-9a-f]{3,8}\b|rgba?\(/i.test(r.value))
  assert.deepEqual(offenders.map((r) => `${r.file}: ${r.property}: ${r.value}`), [])
})

test('form controls and buttons use the strong border, which is the one that meets 3:1', () => {
  const css = read('../src/styles/components.css') + read('../src/styles/tool.css')
  for (const selector of ['.search-input', '.field-input', '.menu-toggle', '.button-secondary', '.theme-toggle']) {
    const body = ruleBody(css, `${selector} {`)
    assert.match(body, /border(-color)?:[^;]*var\(--border-strong\)/, `${selector} must use --border-strong`)
  }
})
