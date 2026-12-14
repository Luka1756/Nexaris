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
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished'))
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
    const soon = TOOLS.filter((t) => !isAvailable(t))
    check('hero: one h1 reading "Nexaris: Create. Convert. Simplify."', (await page.getByRole('heading', { level: 1 }).count()) === 1 && (await page.locator('h1').innerText()).replace(/\s+/g, ' ').includes('Create. Convert. Simplify.'))
    const lines = await page.locator('.hero-title').evaluate((h1) => {
      const range = document.createRange()
      range.selectNodeContents([...h1.childNodes].find((n) => n.nodeType === Node.TEXT_NODE))
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
    })
    check('hero: the headline is compact (two lines on desktop)', lines <= 2, String(lines))
    check('hero: one plain sentence, no buttons competing with search', (await page.locator('.hero .lead').innerText()).split('.').filter(Boolean).length === 2 && (await page.locator('.hero .button').count()) === 0)
    check('hero: the ribbon mark is decorative and not announced', (await page.locator('.hero-mark svg').getAttribute('aria-hidden')) === 'true')
    check('search: the homepage has exactly one search, in the hero, and the header omits its own', (await page.locator('#tool-search').count()) === 1 && (await page.locator('.site-header #tool-search').count()) === 0 && (await page.locator('.hero #tool-search').count()) === 1 && (await page.locator('[role=search]').count()) === 1)
    const ids = await page.locator('.home-flow > section').evaluateAll((s) => s.filter((e) => !e.hidden).map((e) => e.id || e.className.replace('section ', '')))
    check('order: popular, categories, more, coming soon, privacy (favourites and recent only when populated)', JSON.stringify(ids) === JSON.stringify(['popular', 'categories', 'more', 'coming-soon', 'privacy']), JSON.stringify(ids))

    const popular = getPopularTools().filter(isAvailable)
    const cards = await page.locator('#popular .tool-card').evaluateAll((els) => els.map((c) => ({ name: c.querySelector('.tool-card-title').textContent, href: c.querySelector('.tool-card-title a')?.getAttribute('href') ?? null, formats: [...c.querySelectorAll('.format-list li')].map((li) => li.textContent) })))
    check('featured: exactly the registry\'s popular tools that work, in registry order', JSON.stringify(cards.map((c) => c.name)) === JSON.stringify(popular.map((t) => t.name)), JSON.stringify(cards.map((c) => c.name)))
    check('featured: every card links to its tool and shows the tool\'s own formats', cards.every((c) => { const t = popular.find((x) => x.name === c.name); return c.href === `/tools/${t.id}/` && JSON.stringify(c.formats) === JSON.stringify(t.formats) }), JSON.stringify(cards))
    check('featured: no coming-soon tool is mixed in', (await page.locator('#popular .badge, #popular .is-coming-soon').count()) === 0)
    check('featured: View all links to /tools/', (await page.getByRole('link', { name: 'View all', exact: true }).getAttribute('href')) === '/tools/')
    const more = await page.locator('.more .tool-card-title a').evaluateAll((a) => a.map((x) => x.getAttribute('href')))
    const expectedMore = available.filter((t) => !t.popular).map((t) => `/tools/${t.id}/`)
    check('more tools: the working tools that are not featured', JSON.stringify(more) === JSON.stringify(expectedMore), JSON.stringify(more))
    const heroLink = null
    const soonNames = await page.locator('.coming-soon .soon-name').allTextContents()
    check('coming soon: every unbuilt tool is listed, grouped by category, and none is a link', JSON.stringify(soonNames.sort()) === JSON.stringify(soon.map((t) => t.name).sort()) && (await page.locator('.coming-soon a').count()) === 0 && (await page.locator('.coming-soon h3').allTextContents()).join() === CATEGORIES.filter((c) => soon.some((t) => t.category === c.id)).map((c) => c.name).join())
    check('coming soon: each row says so in text, and the section says nothing works yet', (await page.locator('.coming-soon .badge').count()) === soon.length && /do not work yet/.test(await page.locator('.soon-note').innerText()))
    const cats = await page.locator('#categories .category-card h3 a').evaluateAll((a) => a.map((x) => [x.textContent, x.getAttribute('href')]))
    check('categories: Convert, Edit and Create link to their existing routes', JSON.stringify(cats) === JSON.stringify(CATEGORIES.map((c) => [c.name, c.path])), JSON.stringify(cats))
    check('privacy: plain statement, no numbers', /stay on your device/i.test(await page.locator('.privacy').innerText()) && !/\d/.test(await page.locator('.privacy').innerText()))
    check('no fabricated statistics or testimonials', !/\d[\d,.]*\s*(\+|k|m)?\s*(users|downloads|people|files|conversions|%)|testimonial/i.test((await page.locator('main').innerText()).replace(/“Coming soon”/g, '')))
    check('copy: none of the marketing phrases the brief rules out', !/seamless|powerful|effortless|supercharge|unlock|revolution|next-gen|cutting-edge|AI-powered|lightning/i.test(await page.locator('main').innerText()))
    const headings = await page.locator('main h1, main h2, main h3').evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])))
    check('headings never skip a level', headings.every((l, i) => i === 0 || l <= headings[i - 1] + 1), headings.join())
    await page.context_.close()
  }

  // ── 2. Favourites and Recent appear only when populated ─────────────
  {
    const page = await open()
    check('favourites and recent: hidden while empty (no placeholders)', !(await page.locator('#favourites-heading').isVisible()) && !(await page.locator('#recent-heading').isVisible()))
    await page.locator('#popular .fav-button').first().click()
    check('favourites: a starred working tool appears in its own strip, after the popular tools', await page.locator('.strip.favourites #favourites-heading').isVisible() && (await page.locator('.strip.favourites .tool-card-title').first().textContent()) === 'Image Converter')
    await page.locator('.strip.favourites .fav-button').first().click()
    check('favourites: un-starring removes the strip again', !(await page.locator('#favourites-heading').isVisible()))
    await page.evaluate(() => localStorage.setItem('nexaris:recents', JSON.stringify(['image-resizer'])))
    await page.reload()
    await page.waitForSelector('.hero')
    check('recent: a used tool appears in the recent strip', (await page.locator('.strip.recent .tool-card-title').first().textContent()) === 'Image Resizer')
    await page.context_.close()
  }

  // ── 3. No catalogue counts ──────────────────────────────────────────
  {
    const page = await open()
    const visible = await page.locator('main').innerText()
    check('no catalogue counts in the visible homepage text', !COUNT.test(visible), (visible.match(COUNT) ?? [''])[0])
    check('no ".category-count" element and no count wording', (await page.locator('.category-count').count()) === 0 && !/across three categories|tools · /i.test(visible))
    const html = await readFile(path.join(DIST, 'index.html'), 'utf8')
    const staticText = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')
    check('no catalogue counts in the static HTML fallback either', !COUNT.test(staticText), (staticText.match(COUNT) ?? [''])[0])
    await page.context_.close()
  }

  // ── 4. The hero search (same component, larger) ─────────────────────
  {
    const page = await open()
    const input = page.locator('#tool-search')
    await page.locator('main').click({ position: { x: 2, y: 2 } })
    await page.keyboard.press('/')
    check('search: "/" focuses the hero search', (await page.evaluate(() => document.activeElement?.id)) === 'tool-search')
    await page.locator('.suggestion', { hasText: 'png' }).click()
    check('search: a suggestion fills the box and opens matching results', (await input.inputValue()) === 'png' && (await page.locator('.search-option').count()) >= 1)
    const box = await page.locator('.search-panel').boundingBox()
    const field = await page.locator('.search-field').boundingBox()
    check('search: the results panel sits directly under the field, the same width', Math.abs(box.x - field.x) < 2 && Math.abs(box.width - field.width) < 2 && box.y >= field.y + field.height - 1, JSON.stringify({ box, field }))
    check('search: results are real links with role=option (native new-tab behaviour kept)', (await page.locator('a.search-option[role=option]').count()) >= 1)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await input.fill('resizer')
    await page.keyboard.press('Enter')
    await page.waitForURL('**/tools/image-resizer/')
    check('search: Enter opens the tool', page.url().endsWith('/tools/image-resizer/'))
    await page.context_.close()
  }
  for (const [name, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile', VIEWPORTS.mobile]]) {
    const page = await open(viewport)
    const search = await page.locator('#tool-search').boundingBox()
    const firstCard = await page.locator('#popular .tool-card').first().boundingBox()
    check(`first screen (${name}): the search is fully visible`, search.y + search.height <= viewport.height, JSON.stringify(search))
    check(`first screen (${name}): a working tool is already on screen`, firstCard.y < viewport.height - 60, JSON.stringify(firstCard))
    await page.context_.close()
  }

  // ── 5. Responsive ───────────────────────────────────────────────────
  for (const width of [320, 375, 414, 600, 768, 820, 1024, 1280, 1440, 1920]) {
    const page = await open({ width, height: 900 })
    check(`no horizontal overflow at ${width}px`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const h1 = await page.locator('.hero-title').boundingBox()
    check(`headline fits its container at ${width}px`, h1.x >= 0 && h1.x + h1.width <= width, JSON.stringify(h1))
    const sizes = await page.locator('.suggestion, .view-all, .category-card').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect().height))
    check(`suggestions and links are at least 44px tall at ${width}px`, Math.min(...sizes) >= 43.9, String(Math.min(...sizes)))
    const rail = await page.locator('.home-flow').evaluate((e) => getComputedStyle(e, '::before').width)
    check(`the rail is a hairline at ${width}px`, rail === '1px', rail)
    if (width >= 1024) {
      const [copy, mark] = await Promise.all([page.locator('.hero-copy').boundingBox(), page.locator('.hero-mark').boundingBox()])
      check(`desktop (${width}px): headline and mark sit side by side`, mark.x >= copy.x + copy.width - 1, JSON.stringify({ copy, mark }))
      const tops = await page.locator('#popular .tool-card').evaluateAll((c) => c.map((x) => Math.round(x.getBoundingClientRect().top)))
      check(`desktop (${width}px): the working tools share one row`, new Set(tops).size === 1, tops.join())
    }
    await page.context_.close()
  }

  // ── 5b. Coming soon on narrow screens: stacked rows, readable label, still no links ──
  {
    const page = await open(VIEWPORTS.mobile)
    const row = await page.locator('.coming-soon li').first().evaluate((li) => {
      const n = li.querySelector('.soon-name').getBoundingClientRect()
      const b = li.querySelector('.badge')
      return { stacked: b.getBoundingClientRect().top >= n.bottom - 1, label: b.textContent, size: parseFloat(getComputedStyle(b).fontSize), height: li.getBoundingClientRect().height }
    })
    check('coming soon (mobile): the label sits under the name, at least 14px, row at least 44px tall', row.stacked && row.label === 'Coming soon' && row.size >= 14 && row.height >= 44, JSON.stringify(row))
    check('coming soon (mobile): still no links and every row labelled', (await page.locator('.coming-soon a').count()) === 0 && (await page.locator('.coming-soon li').count()) === (await page.locator('.coming-soon .badge').count()))
    await page.context_.close()
  }

  // ── 6. Identity: obsidian, violet, lavender; no pear or coral ───────
  {
    const colours = async (colorScheme, theme) => {
      const page = await open(VIEWPORTS.desktop, { colorScheme, theme })
      const v = await page.evaluate(() => {
        const out = { bg: getComputedStyle(document.body).backgroundColor, offenders: [] }
        const banned = ['rgb(213, 240, 120)', 'rgb(241, 139, 121)']
        for (const e of document.querySelectorAll('.home *, .site-header *, .site-footer *')) {
          const s = getComputedStyle(e)
          for (const p of ['color', 'backgroundColor', 'borderTopColor', 'borderLeftColor', 'outlineColor', 'fill', 'stroke']) if (banned.includes(s[p]) && !(p === 'borderTopColor' && s.borderTopWidth === '0px')) out.offenders.push(`${e.className || e.tagName}:${p}`)
        }
        return out
      })
      await page.context_.close()
      return v
    }
    const dark = await colours('dark', 'dark')
    const system = await colours('dark', undefined)
    const light = await colours('light', 'light')
    check('Dark is near-black obsidian', dark.bg === 'rgb(11, 10, 16)', dark.bg)
    check('System (OS dark) matches Dark', system.bg === dark.bg)
    check('Light keeps Lilac Mist', light.bg === 'rgb(240, 234, 246)', light.bg)
    check('no Pear or Coral anywhere on the homepage or shell, in either theme', dark.offenders.length === 0 && light.offenders.length === 0, dark.offenders.concat(light.offenders).join(', '))
  }

  // ── 7. Themes and accessibility ─────────────────────────────────────
  for (const [mode, colorScheme, theme] of [['Dark', 'dark', 'dark'], ['Light', 'light', 'light'], ['System (OS dark)', 'dark', undefined], ['System (OS light)', 'light', undefined]]) {
    for (const [name, viewport] of [['desktop', VIEWPORTS.desktop], ['tablet', VIEWPORTS.tablet], ['mobile', VIEWPORTS.mobile]]) {
      const page = await open(viewport, { colorScheme, theme })
      await axe(page, `home, ${name}, ${mode}`)
      await page.locator('#tool-search').fill('image')
      await axe(page, `home with search results open, ${name}, ${mode}`)
      await page.context_.close()
    }
  }

  // ── 8. Fonts, motion, keyboard ──────────────────────────────────────
  {
    const context = await browser.newContext({ viewport: VIEWPORTS.desktop })
    const page = await newPage(context)
    const fonts = []
    page.on('response', (r) => { if (/\.woff2$/.test(r.url())) fonts.push(r.url().split('/').pop()) })
    await page.goto(site.url + '/')
    await page.waitForSelector('.hero')
    await page.evaluate(() => document.fonts.ready)
    check('fonts: Inter, Space Grotesk and IBM Plex Mono (for formats) load on the homepage, all self-hosted', ['inter', 'space-grotesk', 'ibm-plex-mono'].every((f) => fonts.some((n) => n.startsWith(f))), fonts.join())
    await context.close()
  }
  {
    const motion = async (reducedMotion) => {
      const context = await browser.newContext({ viewport: VIEWPORTS.desktop, reducedMotion })
      const page = await newPage(context)
      await page.goto(site.url + '/')
      await page.waitForSelector('.hero')
      const v = await page.locator('.ribbon').evaluate((e) => getComputedStyle(e).animationName)
      await context.close()
      return v
    }
    check('motion: the ribbon reveal plays once when motion is allowed', (await motion('no-preference')) === 'ribbon-in')
    check('motion: with reduced motion there is no animation at all', (await motion('reduce')) === 'none')
    const page = await open()
    check('motion: nothing on the page loops', (await page.evaluate(() => document.getAnimations().every((a) => a.effect.getComputedTiming().iterations !== Infinity))))
    await page.context_.close()
  }
  {
    const page = await open()
    await page.locator('.skip-link').focus()
    const stops = []
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab')
      stops.push(await page.evaluate(() => { const e = document.activeElement; return e.closest('main') ? (e.id || e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24) : null }))
    }
    const inMain = stops.filter(Boolean)
    check('keyboard: Tab reaches the search, the suggestions, View all, then the first tool', inMain.slice(0, 7).join('|') === 'tool-search|png|compress|resize|mp4|View all|Image Converter', inMain.join('|'))
    await page.locator('#categories .category-card h3 a').first().focus()
    check('keyboard: focus on a category is visible', (await page.locator('#categories .category-card h3 a').first().evaluate((e) => getComputedStyle(e, '::after').outlineStyle)) === 'solid')
    await page.keyboard.press('Enter')
    await page.waitForURL('**/convert/')
    check('keyboard: Enter on a category opens it', page.url().endsWith('/convert/'))
    await page.context_.close()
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
