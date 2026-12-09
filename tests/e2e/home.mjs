// Browser tests for the homepage: structure, real registry data, no catalogue counts, responsive layout,
// themes and accessibility. Run against the real production build in Chrome.

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEWPORTS, axeSource, createRecorder, launchBrowser, newPage, serveStatic } from './harness.mjs'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
const { check, report } = createRecorder()
let exitCode = 1

// A catalogue count is any "N tools", "N available", "N of N" or "across N categories" in visible text.
const COUNT = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen)\s+(tools?|available|categories)\b|\b\d+\s+of\s+\d+\b|across\s+(three|\d+)\s+categories/i

try {
  const { TOOLS, CATEGORIES, getPopularTools, isAvailable } = await import('../../src/tools/registry.js')
  const site = await serveStatic(DIST)
  const browser = await launchBrowser()
  const external = []

  const open = async (viewport = VIEWPORTS.desktop, { colorScheme = 'light', theme } = {}) => {
    const context = await browser.newContext({ viewport, colorScheme, hasTouch: viewport.width < 768 })
    if (theme) await context.addInitScript((t) => localStorage.setItem('nexaris:theme', t), theme)
    const page = await newPage(context)
    page.context_ = context
    page.on('request', (r) => {
      const u = r.url()
      if (!u.startsWith(site.url) && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u)
    })
    await page.goto(site.url + '/')
    await page.waitForSelector('.hero')
    return page
  }
  const axe = async (page, label) => {
    await page.waitForFunction(() => document.getAnimations().length === 0)
    await page.evaluate(axeSource)
    const violations = await page.evaluate(async () =>
      (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target}`),
    )
    check(`axe (includes colour contrast): ${label}`, violations.length === 0, violations.join('; '))
  }

  // ── 1. Content and structure ────────────────────────────────────────
  {
    const page = await open()
    const available = TOOLS.filter(isAvailable)
    check('hero: one h1 reading "Nexaris: Create. Convert. Simplify."', (await page.getByRole('heading', { level: 1 }).count()) === 1 && (await page.locator('h1').innerText()).replace(/\s+/g, ' ').includes('Create. Convert. Simplify.'))
    const lines = await page.locator('.hero-title').evaluate((h1) => {
      const range = document.createRange()
      const node = [...h1.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)
      range.selectNodeContents(node)
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
    })
    check('hero: the tagline is set as three stacked lines', lines === 3, String(lines))
    check('hero: states what Nexaris does', /toolbox/i.test(await page.locator('.hero .lead').innerText()))
    check('hero: composition is decorative (hidden from assistive technology)', (await page.locator('.hero-art').getAttribute('aria-hidden')) === 'true' && (await page.locator('.hero-art .art-cell').count()) === 9)
    check('hero: primary route into the toolbox jumps to the tool section', await (async () => { await page.getByRole('link', { name: 'Open the toolbox' }).click(); return page.url().endsWith('#popular') })())
    await page.goto(site.url + '/')
    await page.waitForSelector('.hero')
    const heroLink = await page.locator('.hero-note a').getAttribute('href')
    check('hero: shortcut goes to a real, available tool', available.some((t) => heroLink === `/tools/${t.id}/`), heroLink)

    const popular = getPopularTools()
    const cards = await page.locator('#popular .tool-card').evaluateAll((els) => els.map((c) => ({ name: c.querySelector('.tool-card-title').textContent, href: c.querySelector('.tool-card-title a')?.getAttribute('href') ?? null, soon: !!c.querySelector('.badge') })))
    check('discovery: shows exactly the registry\'s popular tools', JSON.stringify(cards.map((c) => c.name).sort()) === JSON.stringify(popular.map((t) => t.name).sort()), JSON.stringify(cards.map((c) => c.name)))
    check('discovery: available tools are links to their pages, coming-soon tools are not links', cards.every((c) => { const t = popular.find((x) => x.name === c.name); return isAvailable(t) ? c.href === `/tools/${t.id}/` && !c.soon : c.href === null && c.soon }), JSON.stringify(cards))
    check('discovery: available tools come first', (() => { const flags = cards.map((c) => c.soon); return flags.indexOf(true) === -1 || flags.slice(flags.indexOf(true)).every(Boolean) })())
    check('discovery: coming-soon cards are visibly marked and styled apart', (await page.locator('#popular .tool-card.is-coming-soon .badge:visible').count()) === cards.filter((c) => c.soon).length && (await page.locator('#popular .tool-card.is-coming-soon').first().evaluate((e) => getComputedStyle(e).borderStyle)) === 'dashed')
    check('discovery: View All links to /tools/', (await page.getByRole('link', { name: 'View all', exact: true }).getAttribute('href')) === '/tools/')

    const cats = await page.locator('#categories .category-card h3 a').evaluateAll((a) => a.map((x) => [x.textContent, x.getAttribute('href')]))
    check('categories: Convert, Edit and Create link to their existing routes', JSON.stringify(cats) === JSON.stringify(CATEGORIES.map((c) => [c.name, c.path])), JSON.stringify(cats))
    check('categories: each has a description', (await page.locator('#categories .category-note').allTextContents()).every((t) => t.length > 10))
    check('how it works: three steps in an ordered list', (await page.locator('.how ol.steps > li').count()) === 3 && (await page.locator('.how ol.steps').evaluate((e) => getComputedStyle(e).listStyleType)) === 'none')
    check('privacy: stated in plain words, nothing invented', /stay on your device/i.test(await page.locator('.privacy').innerText()) && !/\d/.test(await page.locator('.privacy').innerText()))
    check('closing: offers a real tool and the directory', (await page.locator('.closing a').evaluateAll((a) => a.map((x) => x.getAttribute('href')))).join() === `${heroLink},/tools/`)
    check('no fabricated statistics or testimonials', !/\d[\d,.]*\s*(\+|k|m)?\s*(users|downloads|people|files|conversions|%)|testimonial|“[^”]+”\s*[—-]/i.test((await page.locator('main').innerText()).replace(/“Coming soon”/g, '')))
    const headings = await page.locator('main h1, main h2, main h3').evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])))
    check('headings never skip a level', headings.every((l, i) => i === 0 || l <= headings[i - 1] + 1), headings.join())
    await page.context_.close()
  }

  // ── 2. No catalogue counts ──────────────────────────────────────────
  {
    const page = await open()
    const visible = await page.locator('main').innerText()
    check('no catalogue counts in the visible homepage text', !COUNT.test(visible), (visible.match(COUNT) ?? [''])[0])
    check('no ".category-count" element and no count wording', (await page.locator('.category-count').count()) === 0 && !/across three categories|tools · /i.test(visible))
    const html = await readFile(path.join(DIST, 'index.html'), 'utf8')
    const staticText = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')
    check('no catalogue counts in the static HTML fallback either', !COUNT.test(staticText), (staticText.match(COUNT) ?? [''])[0])
    await page.locator('#tool-search').fill('image')
    check('search still announces its own result count (allowed: it describes results, not the catalogue)', /\d+ tools? found/.test(await page.locator('[role=status]').first().textContent()))
    await page.context_.close()
  }

  // ── 3. Responsive ───────────────────────────────────────────────────
  for (const width of [320, 375, 414, 600, 768, 820, 1024, 1280, 1440, 1920]) {
    const page = await open({ width, height: 900 })
    check(`no horizontal overflow at ${width}px`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const h1 = await page.locator('.hero-title').boundingBox()
    check(`headline fits its container at ${width}px`, h1.x >= 0 && h1.x + h1.width <= width, JSON.stringify(h1))
    const small = await page.locator('.hero-actions .button, .view-all, .closing .button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect().height))
    check(`buttons and links are at least 44px tall at ${width}px`, Math.min(...small) >= 43.9, String(Math.min(...small)))
    if (width < 768) check(`mobile (${width}px): the hero composition shows two rows`, (await page.locator('.art-cell:visible').count()) === 6)
    if (width >= 1024) {
      const [copy, art] = await Promise.all([page.locator('.hero-copy').boundingBox(), page.locator('.hero-art').boundingBox()])
      check(`desktop (${width}px): headline and composition sit side by side`, art.x >= copy.x + copy.width - 1 && Math.abs(art.y + art.height / 2 - (copy.y + copy.height / 2)) < 160, JSON.stringify({ copy, art }))
      const tops = await page.locator('#categories .category-card').evaluateAll((c) => c.map((x) => Math.round(x.getBoundingClientRect().top)))
      check(`desktop (${width}px): category panels are staggered`, tops[0] < tops[1] && tops[1] < tops[2], tops.join())
    }
    await page.context_.close()
  }

  // ── 4. Themes and accessibility ─────────────────────────────────────
  for (const [mode, colorScheme, theme] of [['Light', 'light', 'light'], ['Dark', 'dark', 'dark'], ['System (OS light)', 'light', undefined], ['System (OS dark)', 'dark', undefined]]) {
    for (const [name, viewport] of [['desktop', VIEWPORTS.desktop], ['tablet', VIEWPORTS.tablet], ['mobile', VIEWPORTS.mobile]]) {
      const page = await open(viewport, { colorScheme, theme })
      await axe(page, `home, ${name}, ${mode}`)
      await page.context_.close()
    }
  }
  {
    const read = async (colorScheme, theme) => {
      const page = await open(VIEWPORTS.desktop, { colorScheme, theme })
      const v = await page.evaluate(() => ({ band: getComputedStyle(document.querySelector('.hero')).backgroundColor, cell: getComputedStyle(document.querySelector('.art-cell')).backgroundColor, bg: getComputedStyle(document.body).backgroundColor }))
      await page.context_.close()
      return v
    }
    const light = await read('light', 'light')
    const dark = await read('dark', 'dark')
    const system = await read('dark', undefined)
    check('light: hero band is the page colour and the cells are raised', light.band === light.bg && light.cell !== light.bg)
    check('dark: hero band is raised and the cells are sunken into it (not a simple inversion)', dark.band !== dark.bg && dark.cell === dark.bg)
    check('System dark follows the same dark treatment as explicit Dark', JSON.stringify(system) === JSON.stringify(dark))
  }

  // ── 5. Keyboard and focus ───────────────────────────────────────────
  {
    const page = await open()
    await page.locator('.skip-link').focus()
    const stops = []
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press('Tab')
      stops.push(await page.evaluate(() => { const e = document.activeElement; return e.closest('main') ? (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 30) : null }))
    }
    check('keyboard: Tab reaches the hero buttons, then the shortcut link, then tool cards', stops.filter(Boolean).slice(0, 3).join('|') === 'Open the toolbox|Browse categories|Image Converter', stops.filter(Boolean).slice(0, 4).join('|'))
    await page.locator('.hero-actions .button').first().focus()
    check('keyboard: focus is visible on hero buttons', !/^none/.test(await page.locator('.hero-actions .button').first().evaluate((e) => getComputedStyle(e).outlineStyle + ' ' + getComputedStyle(e).outlineWidth)))
    await page.locator('#categories .category-card h3 a').first().focus()
    check('keyboard: focus on a category panel is drawn around the whole panel', (await page.locator('#categories .category-card h3 a').first().evaluate((e) => getComputedStyle(e, '::after').outlineStyle)) === 'solid')
    await page.keyboard.press('Enter')
    await page.waitForURL('**/convert/')
    check('keyboard: Enter on a category opens it', page.url().endsWith('/convert/'))
    await page.context_.close()
  }
  {
    const page = await open()
    await page.locator('#popular .tool-card-title a').first().click()
    await page.waitForURL('**/tools/**')
    check('navigation: an available tool card opens its tool', /\/tools\/[a-z-]+\/$/.test(page.url()))
    await page.goBack()
    await page.waitForSelector('.hero')
    await page.getByRole('link', { name: 'Browse categories' }).click()
    check('navigation: "Browse categories" jumps to the categories', page.url().endsWith('#categories'))
    await page.context_.close()
  }
  {
    const context = await browser.newContext({ viewport: VIEWPORTS.mobile, reducedMotion: 'reduce' })
    const page = await newPage(context)
    await page.goto(site.url + '/')
    await page.waitForSelector('.hero')
    const d = await page.locator('.category-go svg').first().evaluate((e) => getComputedStyle(e).transitionDuration)
    check('reduced motion: the hover movement is effectively off', parseFloat(d) < 0.01, d)
    await context.close()
  }

  check('no external requests from the homepage', external.length === 0, external.join(', '))

  await browser.close()
  await site.close()
  exitCode = 0
} catch (error) {
  console.error(error)
  exitCode = 1
}
const code = report('home e2e')
process.exit(exitCode === 0 ? code : 1)
