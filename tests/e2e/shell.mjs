// Browser tests for the site-wide shell: header, navigation, mobile menu, global search and footer.
// Run against the real production build in Chrome.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEWPORTS, axeSource, createRecorder, launchBrowser, newPage, serveStatic } from './harness.mjs'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
const { check, report } = createRecorder()
let exitCode = 1

try {
  const site = await serveStatic(DIST)
  const browser = await launchBrowser()
  const external = []

  const open = async (route = '/', { viewport = VIEWPORTS.desktop, colorScheme = 'light', theme } = {}) => {
    const context = await browser.newContext({ viewport, colorScheme, hasTouch: viewport.width < 768 })
    if (theme) await context.addInitScript((t) => localStorage.setItem('nexaris:theme', t), theme)
    const page = await newPage(context)
    page.context_ = context
    page.on('request', (r) => {
      const u = r.url()
      if (!u.startsWith(site.url) && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u)
    })
    await page.goto(site.url + route)
    await page.waitForSelector('.site-header', { timeout: 30000 })
    return page
  }
  const axe = async (page, label) => {
    // Let colour transitions finish: axe would otherwise read a half-blended colour from a button that was just pressed.
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished'))
    await page.evaluate(axeSource)
    const violations = await page.evaluate(async () =>
      (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target}`),
    )
    check(`axe (includes colour contrast): ${label}`, violations.length === 0, violations.join('; '))
  }
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  const menuOpen = (page) => page.locator('[data-testid=menu-toggle]').getAttribute('aria-expanded').then((v) => v === 'true')
  const menuVisible = (page) => page.locator('#site-menu').isVisible()
  const toggle = (page) => page.locator('[data-testid=menu-toggle]')

  // ── 1. Desktop header ───────────────────────────────────────────────
  {
    const page = await open('/')
    check('desktop: menu button hidden', !(await toggle(page).isVisible()))
    check('desktop: navigation is visible without opening anything', await page.locator('.site-nav').isVisible())
    const links = await page.locator('.site-nav a').evaluateAll((a) => a.map((x) => [x.textContent, x.getAttribute('href')]))
    check('desktop: nav labels and destinations', JSON.stringify(links) === JSON.stringify([['Home', '/'], ['Convert', '/convert/'], ['Edit', '/edit/'], ['Create', '/create/'], ['Favourites', '/favourites/'], ['All Tools', '/tools/']]), JSON.stringify(links))
    check('desktop: Home is the current page', (await page.locator('.site-nav a[aria-current=page]').textContent()) === 'Home')
    // Phase 3 revision: the homepage's only search is the hero's, so the header omits its own there (checked on /convert/ too).
    check('desktop: the homepage header has the theme selector, and its one search is in the hero', (await page.locator('.site-header [data-testid=theme-toggle]').isVisible()) && (await page.locator('.site-header #tool-search').count()) === 0 && (await page.locator('.hero #tool-search').isVisible()))
    const inner = await open('/convert/')
    check('desktop: other pages keep search and theme selector in the header', (await inner.locator('.site-header #tool-search').isVisible()) && (await inner.locator('.site-header [data-testid=theme-toggle]').isVisible()))
    check('desktop: theme option labels are hidden (icons only, each still named)', !(await page.locator('.theme-option-label').first().isVisible()) && (await page.locator('[data-testid=theme-option-dark]').getAttribute('aria-label')) === 'Dark theme')
    check('desktop: the "/" hint is shown and hidden from assistive technology', (await page.locator('.search-hint').isVisible()) && (await page.locator('.search-hint').getAttribute('aria-hidden')) === 'true')
    check('desktop: header is one row', (await page.locator('.site-header').evaluate((e) => e.getBoundingClientRect().height)) < 90)
    const order = await page.evaluate(() => [...document.querySelectorAll('.site-header a, .site-header button, .site-header input')].filter((e) => e.offsetParent !== null).map((e) => e.getAttribute('data-testid') || e.id || e.textContent.trim() || e.getAttribute('aria-label')))
    check('desktop: tab order matches the visual order (wordmark, search, nav, theme)', order.indexOf('tool-search') < order.indexOf('Home') && order.indexOf('Home') < order.indexOf('theme-option-light'), order.join())
    await page.goto(site.url + '/edit/')
    await page.waitForSelector('.site-nav')
    check('desktop: a category page marks its own nav item as the current page', (await page.locator('.site-nav a[aria-current=page]').textContent()) === 'Edit')
    await page.goto(site.url + '/tools/image-resizer/')
    await page.waitForSelector('.site-nav')
    check('desktop: a tool page marks its category', (await page.locator('.site-nav a[aria-current=true]').textContent()) === 'Edit')
    await page.context_.close()
  }

  // ── 2. Widths: no overflow, usable header ───────────────────────────
  for (const width of [320, 375, 414, 768, 1024, 1150, 1280, 1440]) {
    const page = await open('/', { viewport: { width, height: 800 } })
    check(`no horizontal overflow at ${width}px`, await noOverflow(page))
    const searchBox = await page.locator('#tool-search').boundingBox()
    check(`search stays usable at ${width}px`, searchBox && searchBox.width >= 140 && searchBox.x >= 0 && searchBox.x + searchBox.width <= width, JSON.stringify(searchBox))
    const small = width < 1152
    check(`menu button is ${small ? 'shown' : 'hidden'} at ${width}px`, (await toggle(page).isVisible()) === small)
    if (small) {
      const b = await toggle(page).boundingBox()
      check(`menu button is at least 44px at ${width}px`, b.width >= 44 && b.height >= 44, JSON.stringify(b))
    }
    await page.context_.close()
  }

  // ── 3. Mobile menu ──────────────────────────────────────────────────
  for (const theme of ['light', 'dark']) {
    const page = await open('/convert/', { viewport: VIEWPORTS.mobile, theme })
    const t = toggle(page)
    check(`mobile ${theme}: menu starts closed and hidden`, !(await menuOpen(page)) && !(await menuVisible(page)))
    check(`mobile ${theme}: the button names the menu and controls it`, (await t.getAttribute('aria-controls')) === 'site-menu' && !!(await t.getAttribute('aria-label')))
    await t.click()
    check(`mobile ${theme}: opens`, (await menuOpen(page)) && (await menuVisible(page)))
    check(`mobile ${theme}: no horizontal overflow when open`, await noOverflow(page))
    const sizes = await page.locator('#site-menu .site-nav a, #site-menu .theme-option').evaluateAll((els) => els.map((e) => Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height)))
    check(`mobile ${theme}: menu links and theme buttons are at least 44px`, Math.min(...sizes) >= 44, String(Math.min(...sizes)))
    check(`mobile ${theme}: current page is marked`, (await page.locator('#site-menu a[aria-current=page]').count()) + (await page.locator('#site-menu a[aria-current=true]').count()) === 1)
    check(`mobile ${theme}: theme options show their labels`, (await page.locator('#site-menu .theme-option-label').allTextContents()).join() === 'Light,Dark,System')
    await axe(page, `mobile menu open, ${theme}`)
    await page.keyboard.press('Escape')
    check(`mobile ${theme}: Escape closes and returns focus to the button`, !(await menuOpen(page)) && (await page.evaluate(() => document.activeElement?.dataset.testid)) === 'menu-toggle')
    await axe(page, `mobile menu closed, ${theme}`)
    await t.click()
    await page.locator('#site-menu a', { hasText: 'Edit' }).click()
    await page.waitForURL('**/edit/')
    check(`mobile ${theme}: following a link navigates and the menu is closed`, !(await menuOpen(page)) && page.url().endsWith('/edit/'))
    await page.context_.close()
  }
  {
    const page = await open('/', { viewport: VIEWPORTS.mobile })
    await toggle(page).click()
    await page.mouse.click(10, 700)
    check('mobile: a click outside closes the menu', !(await menuOpen(page)))
    await toggle(page).click()
    await page.locator('#tool-search').focus()
    check('mobile: focusing search closes the menu', !(await menuOpen(page)))
    await toggle(page).click()
    await page.keyboard.press('Tab')
    check('mobile: Tab from the button moves into the menu links', (await page.evaluate(() => document.activeElement?.closest('#site-menu') !== null)))
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForFunction(() => document.querySelector('[data-testid=menu-toggle]').getAttribute('aria-expanded') === 'false')
    check('mobile: growing to desktop closes the menu state and shows the nav inline', !(await menuOpen(page)) && (await page.locator('.site-nav').isVisible()))
    await page.context_.close()
  }
  {
    const page = await open('/', { viewport: VIEWPORTS.mobile })
    await toggle(page).click()
    await page.locator('[data-testid=theme-option-dark]').click()
    check('mobile: the theme can be changed from the menu', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark')
    await page.context_.close()
  }

  // ── 4. Global search ────────────────────────────────────────────────
  {
    const page = await open('/')
    const input = page.locator('#tool-search')
    check('search: combobox with a visible label and keyboard shortcut', (await input.getAttribute('role')) === 'combobox' && (await input.getAttribute('aria-keyshortcuts')) === '/' && (await page.locator('label[for=tool-search]').count()) === 1)
    await page.locator('main').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('/')
    check('search: "/" focuses it', await page.evaluate(() => document.activeElement?.id) === 'tool-search')
    await input.fill('resiz')
    check('search: by name, results open', (await input.getAttribute('aria-expanded')) === 'true' && (await page.locator('.search-option').first().textContent()).includes('Image Resizer'))
    await input.fill('RESIZER')
    check('search: case-insensitive', (await page.locator('.search-option').count()) >= 1)
    await input.fill('jpeg')
    check('search: by keyword', (await page.locator('.search-option').count()) >= 1)
    await input.fill('zzzzqqq')
    const text = await page.locator('.search-empty').innerText()
    check('search: clear no-results state with guidance', /No tools match/.test(text) && /Try/.test(text) && (await page.locator('.search-option').count()) === 0, text)
    await input.fill('')
    check('search: empty query shows no results panel', (await input.getAttribute('aria-expanded')) === 'false')
    await input.fill('resiz')
    await page.keyboard.press('ArrowDown')
    check('search: arrow keys move the active option (aria-activedescendant)', !!(await input.getAttribute('aria-activedescendant')))
    await page.keyboard.press('Escape')
    check('search: Escape closes the results', (await input.getAttribute('aria-expanded')) === 'false' && (await input.inputValue()) === 'resiz')
    await page.keyboard.press('Escape')
    check('search: a second Escape clears it', (await input.inputValue()) === '')
    await input.fill('resizer')
    await page.keyboard.press('Enter')
    await page.waitForURL('**/tools/image-resizer/')
    check('search: Enter opens the tool', page.url().endsWith('/tools/image-resizer/'))
    await page.goto(site.url + '/')
    await page.waitForSelector('#tool-search')
    await page.locator('#tool-search').fill('converter')
    await page.locator('.search-option').first().click()
    await page.waitForURL('**/tools/**')
    check('search: clicking a result navigates', /\/tools\/image-converter\/$/.test(page.url()))
    await page.context_.close()
  }
  // Results are real links: native new-tab behaviour works, and nothing interactive is nested.
  {
    const page = await open('/')
    const input = page.locator('#tool-search')
    await input.fill('resizer')
    const option = page.locator('.search-option').first()
    check('search result: is a real link (<a href>) that carries role=option', (await option.evaluate((e) => e.tagName)) === 'A' && (await option.getAttribute('role')) === 'option' && (await option.getAttribute('href')) === '/tools/image-resizer/')
    check('search result: no interactive element is nested inside an option', (await page.locator('.search-option a, .search-option button, .search-option input, .search-option [tabindex]').count()) === 0)
    check('search result: not a tab stop (focus stays in the input; the arrow keys drive the list)', (await option.getAttribute('tabindex')) === '-1')
    await page.keyboard.press('Tab')
    check('search result: Tab leaves the search instead of stepping through results', !(await page.evaluate(() => document.activeElement?.classList.contains('search-option'))))
    await input.fill('resizer')
    const [newTab] = await Promise.all([page.context_.waitForEvent('page'), option.click({ button: 'middle' })])
    await newTab.waitForLoadState()
    check('search result: middle-click opens the tool in a new tab', newTab.url().endsWith('/tools/image-resizer/'), newTab.url())
    check('search result: the original page stays where it was', page.url() === site.url + '/')
    await newTab.close()
    await input.fill('resizer')
    const [ctrlTab] = await Promise.all([page.context_.waitForEvent('page'), page.locator('.search-option').first().click({ modifiers: ['Control'] })])
    await ctrlTab.waitForLoadState()
    check('search result: Ctrl-click opens the tool in a new tab', ctrlTab.url().endsWith('/tools/image-resizer/') && page.url() === site.url + '/', ctrlTab.url())
    await ctrlTab.close()
    await input.fill('resizer')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.waitForURL('**/tools/image-resizer/')
    check('search result: keyboard selection with Enter still opens the tool', page.url().endsWith('/tools/image-resizer/'))
    await page.goto(site.url + '/')
    await page.waitForSelector('#tool-search')
    await page.locator('#tool-search').fill('pdf')
    const soon = page.locator('.search-option[aria-disabled=true]').first()
    check('search result: a coming-soon tool is not a link and says so when chosen', (await soon.count()) === 1 && (await soon.getAttribute('href')) === null)
    await soon.click({ force: true }) // aria-disabled marks it unavailable, but it must still respond to a click
    check('search result: choosing a coming-soon tool stays on the page and shows a notice', page.url() === site.url + '/' && /coming soon/i.test(await page.locator('body').innerText()))
    await page.context_.close()
  }
  for (const width of [320, 375, 768]) {
    const page = await open('/', { viewport: { width, height: 800 } })
    await page.locator('#tool-search').fill('image')
    const box = await page.locator('.search-panel').boundingBox()
    check(`search panel stays inside the viewport at ${width}px`, box && box.x >= 0 && box.x + box.width <= width, JSON.stringify(box))
    await page.context_.close()
  }

  // ── 5. Footer ───────────────────────────────────────────────────────
  {
    const page = await open('/')
    const footer = page.locator('.site-footer')
    check('footer: is the contentinfo landmark with a labelled navigation', (await footer.evaluate((e) => e.tagName)) === 'FOOTER' && (await page.locator('.footer-nav').getAttribute('aria-label')) === 'Footer')
    const links = await footer.locator('a').evaluateAll((a) => a.map((x) => [x.textContent.trim(), x.getAttribute('href')]).filter(([, h]) => h !== '/'))
    check('footer: links to the required destinations only', JSON.stringify(links) === JSON.stringify([['Home', '/'], ['All Tools', '/tools/'], ['Favourites', '/favourites/'], ['Convert', '/convert/'], ['Edit', '/edit/'], ['Create', '/create/'], ['Open-source licences', '/licenses/']].filter(([, h]) => h !== '/')), JSON.stringify(links))
    const text = await footer.innerText()
    check('footer: no tool counts and no invented contact details', !/\d+ tools?/i.test(text) && !(await footer.locator('a[href^="mailto:"], a[href^="http"], a[href^="tel:"]').count()))
    check('footer: Licences link works', await (async () => { await footer.locator('a', { hasText: 'licences' }).click(); await page.waitForURL('**/licenses/'); return (await page.locator('main h1').textContent()).length > 0 })())
    await page.context_.close()
  }
  {
    const page = await open('/')
    check('header: no tool counts', !/\d+ tools?/i.test(await page.locator('.site-header').innerText()))
    await page.context_.close()
  }

  // ── 6. Skip link, landmarks, focus, accessibility ───────────────────
  {
    const page = await open('/')
    await page.keyboard.press('Tab')
    check('skip link is the first tab stop and becomes visible', (await page.evaluate(() => document.activeElement?.className)).includes('skip-link') && (await page.locator('.skip-link').boundingBox()).y >= 0)
    await page.keyboard.press('Enter')
    check('skip link moves focus to main', (await page.evaluate(() => document.activeElement?.id)) === 'main')
    const landmarks = await page.evaluate(() => ({ header: document.querySelectorAll('header.site-header').length, main: document.querySelectorAll('main').length, footer: document.querySelectorAll('footer.site-footer').length, navs: [...document.querySelectorAll('nav')].map((n) => n.getAttribute('aria-label')) }))
    check('landmarks: one header, one main, one footer, labelled navs', landmarks.header === 1 && landmarks.main === 1 && landmarks.footer === 1 && landmarks.navs.join() === 'Main,Footer', JSON.stringify(landmarks))
    await page.locator('.site-nav a').nth(1).focus()
    const outline = await page.locator('.site-nav a').nth(1).evaluate((e) => getComputedStyle(e).outlineStyle + ' ' + getComputedStyle(e).outlineWidth)
    check('focus is visible on navigation links', !/^none/.test(outline), outline)
    await page.context_.close()
  }
  for (const theme of ['light', 'dark']) {
    for (const [name, viewport] of [['desktop', VIEWPORTS.desktop], ['tablet', VIEWPORTS.tablet], ['mobile', VIEWPORTS.mobile]]) {
      const page = await open('/', { viewport, theme })
      await axe(page, `shell, ${name}, ${theme}`)
      await page.locator('#tool-search').fill('image')
      await axe(page, `shell with search results, ${name}, ${theme}`)
      await page.context_.close()
    }
  }
  {
    const page = await open('/', { colorScheme: 'dark' })
    await page.evaluate(() => localStorage.removeItem('nexaris:theme'))
    await page.reload()
    await page.waitForSelector('.site-header')
    // Dark is Obsidian since the Phase 3 revision (was Midnight Plum).
    check('System theme: header follows the operating system (dark)', (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(11, 10, 16)')
    await page.context_.close()
  }
  {
    const context = await browser.newContext({ viewport: VIEWPORTS.mobile, reducedMotion: 'reduce' })
    const page = await newPage(context)
    await page.goto(site.url + '/')
    await page.waitForSelector('.site-header')
    const d = await page.locator('.menu-toggle').evaluate((e) => getComputedStyle(e).transitionDuration)
    check('reduced motion: transitions are effectively off', parseFloat(d) < 0.01, d)
    await context.close()
  }

  check('no external requests from any shell page', external.length === 0, external.join(', '))

  await browser.close()
  await site.close()
  exitCode = 0
} catch (error) {
  console.error(error)
  exitCode = 1
}
const code = report('shell e2e')
process.exit(exitCode === 0 ? code : 1)
