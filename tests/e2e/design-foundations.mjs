// Browser tests for the design foundations: themes (Light, Dark, System), fonts, licences page,
// favicon and contrast. Run against the real production build in Chrome.

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEWPORTS, axeSource, createRecorder, launchBrowser, newPage, serveStatic } from './harness.mjs'
import { makePng } from '../helpers/png.js'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
const { check, report } = createRecorder()
let exitCode = 1

const OBSIDIAN = 'rgb(11, 10, 16)' // Phase 3 revision: Dark is near-black obsidian (was Obsidian)
const MIST = 'rgb(240, 234, 246)'

try {
  const site = await serveStatic(DIST)
  const browser = await launchBrowser()

  const open = async (route = '/', { viewport = VIEWPORTS.desktop, colorScheme = 'light', init, blockApp = false } = {}) => {
    const context = await browser.newContext({ viewport, colorScheme })
    if (init) await context.addInitScript(init)
    const page = await newPage(context)
    page.context_ = context
    page.external = []
    page.fonts = []
    page.on('request', (r) => {
      const u = r.url()
      if (!u.startsWith(site.url) && !u.startsWith('data:') && !u.startsWith('blob:')) page.external.push(u)
    })
    page.on('response', (r) => { if (/\/fonts\//.test(r.url())) page.fonts.push({ url: r.url(), status: r.status(), type: r.headers()['content-type'] }) })
    if (blockApp) await page.route('**/assets/*.js', (route) => route.abort())
    await page.goto(site.url + route)
    if (!blockApp) await page.waitForSelector('.site-header', { timeout: 30000 })
    return page
  }
  const bodyBg = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const themeAttr = (page) => page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  const stored = (page) => page.evaluate(() => localStorage.getItem('nexaris:theme'))
  const pressed = (page) => page.locator('[data-testid=theme-toggle] button[aria-pressed=true]').evaluateAll((els) => els.map((e) => e.dataset.themeMode).join())
  // Below 72rem the theme toggle lives in the menu panel, so open it first when it is hidden.
  const choose = async (page, mode) => {
    const option = page.locator(`[data-testid=theme-option-${mode}]`)
    if (!(await option.isVisible())) await page.locator('[data-testid=menu-toggle]').click()
    await option.click()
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

  // ── 1. Head, fonts and favicon in the built HTML ────────────────────
  {
    const html = await readFile(path.join(DIST, 'index.html'), 'utf8')
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'))
    const firstScript = head.indexOf('<script')
    check('the inline theme script is the first script in <head>', head.slice(firstScript).startsWith('<script>try{var t=localStorage.getItem(\'nexaris:theme\')'), head.slice(firstScript, firstScript + 80))
    check('it comes before the stylesheet and the app script', firstScript < head.indexOf('rel="stylesheet"') && firstScript < head.indexOf('type="module"'))
    check('Inter and Space Grotesk are preloaded', head.includes('href="/fonts/inter-latin-wght-normal.woff2"') && head.includes('href="/fonts/space-grotesk-latin-wght-normal.woff2"') && (head.match(/rel="preload"[^>]*as="font"[^>]*crossorigin/g) ?? []).length === 2)
    check('IBM Plex Mono is not preloaded', !/rel="preload"[^>]*plex/i.test(head))
    check('colour-scheme and theme-color metas are present', head.includes('name="color-scheme" content="light dark"') && (head.match(/name="theme-color"/g) ?? []).length === 2)
    const favicon = await readFile(path.join(DIST, 'favicon.svg'), 'utf8')
    check('the favicon is the ribbon N in obsidian, violet and lavender (no plum or pear)', favicon.includes('#0b0a10') && favicon.includes('#9166ff') && favicon.includes('#c4b5fd') && !/#21172f|#b69ae8|#d5f078/i.test(favicon) && !favicon.includes('#0e7490'))
    for (const route of ['index.html', 'edit/index.html', 'tools/image-converter/index.html', 'licenses/index.html', '404.html']) {
      const text = await readFile(path.join(DIST, route), 'utf8')
      check(`${route}: has the boot script and the title`, text.includes("localStorage.getItem('nexaris:theme')") && /<title>[^<]*Nexaris[^<]*<\/title>/.test(text))
    }
  }

  // ── 2. Fonts really load, from this site only ───────────────────────
  {
    const page = await open('/')
    await page.evaluate(() => document.fonts.ready)
    const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replaceAll('"', '')))
    check('Inter and Space Grotesk are loaded on the home page', loaded.includes('Inter') && loaded.includes('Space Grotesk'), loaded.join())
    // Requirement change (Phase 3 revision): the homepage shows format chips and search suggestions in IBM Plex Mono, so it loads
    // on the home page (still self-hosted, one 400-weight file). The shell on other pages stays Inter-only (checked below).
    check('IBM Plex Mono is loaded on the home page for formats, from this site only', loaded.includes('IBM Plex Mono') && page.fonts.filter((f) => /plex/.test(f.url)).length === 1, JSON.stringify(page.fonts))
    check('font files are served 200 as font/woff2', page.fonts.length >= 2 && page.fonts.every((f) => f.status === 200 && f.type === 'font/woff2'), JSON.stringify(page.fonts))
    check('the body uses Inter and headings use Space Grotesk', await page.evaluate(() => getComputedStyle(document.body).fontFamily.startsWith('Inter') && getComputedStyle(document.querySelector('h1')).fontFamily.startsWith('"Space Grotesk"')))
    check('the wordmark uses Space Grotesk', await page.evaluate(() => getComputedStyle(document.querySelector('.wordmark')).fontFamily.startsWith('"Space Grotesk"')))
    const sizes = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/fonts\//.test(r.name)).reduce((sum, r) => sum + r.encodedBodySize, 0))
    check('the fonts downloaded on the home page are under 80 kB in total', sizes > 0 && sizes < 80_000, String(sizes))
    check('no external requests, no console errors', page.external.length === 0 && page.errors.length === 0, page.external.join() + page.errors.join())
    const scripts = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js')).map((r) => r.decodedBodySize))
    check('the home page script budget holds (largest script under 200 kB, no video engine)', Math.max(...scripts) < 200_000, String(Math.max(...scripts)))
    await page.context_.close()

    const mono = await open('/licenses/')
    await mono.locator('[data-testid=licence-inter] summary').click()
    await mono.waitForFunction(() => /SIL OPEN FONT LICENSE/.test(document.querySelector('[data-testid=licence-inter] pre').textContent))
    await mono.evaluate(() => document.fonts.ready)
    check('IBM Plex Mono loads where technical text is shown (licence text)', await mono.evaluate(() => [...document.fonts].some((f) => f.family.includes('IBM Plex Mono') && f.status === 'loaded')))
    await mono.context_.close()
  }

  // ── 3. System is the default and follows the operating system ──────
  {
    const light = await open('/', { colorScheme: 'light' })
    check('no saved choice: no data-theme, System is selected', (await themeAttr(light)) === null && (await pressed(light)) === 'system' && (await stored(light)) === null)
    check('System with a light OS shows the Lilac Mist background', (await bodyBg(light)) === MIST, await bodyBg(light))
    await light.emulateMedia({ colorScheme: 'dark' })
    check('and follows the OS live to Obsidian, without reloading', (await bodyBg(light)) === OBSIDIAN && (await themeAttr(light)) === null, await bodyBg(light))
    await light.context_.close()
    const dark = await open('/', { colorScheme: 'dark' })
    check('System with a dark OS shows Obsidian', (await bodyBg(dark)) === OBSIDIAN, await bodyBg(dark))
    await dark.context_.close()
  }

  // ── 4. The toggle: three modes, persistence, overriding the OS ─────
  {
    const page = await open('/', { colorScheme: 'light' })
    const toggle = page.locator('[data-testid=theme-toggle]')
    check('the toggle is a labelled group of three buttons', (await toggle.getAttribute('role')) === 'group' && (await toggle.getAttribute('aria-label')) === 'Theme' && (await toggle.locator('button').count()) === 3)
    check('the buttons are named Light theme, Dark theme and System theme', (await toggle.locator('button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')))).join() === 'Light theme,Dark theme,System theme')
    await choose(page, 'dark')
    check('choosing Dark on a light OS: data-theme, saved, dark background', (await themeAttr(page)) === 'dark' && (await stored(page)) === 'dark' && (await bodyBg(page)) === OBSIDIAN && (await pressed(page)) === 'dark')
    await page.reload()
    await page.waitForSelector('.site-header')
    check('Dark persists across a reload', (await themeAttr(page)) === 'dark' && (await bodyBg(page)) === OBSIDIAN && (await pressed(page)) === 'dark')
    await page.goto(site.url + '/edit/')
    await page.waitForSelector('.site-header')
    check('and across pages', (await themeAttr(page)) === 'dark' && (await bodyBg(page)) === OBSIDIAN)
    await choose(page, 'light')
    check('choosing Light: pinned light', (await themeAttr(page)) === 'light' && (await stored(page)) === 'light' && (await bodyBg(page)) === MIST)
    await page.emulateMedia({ colorScheme: 'dark' })
    check('Light stays Light when the OS is dark', (await bodyBg(page)) === MIST)
    await choose(page, 'system')
    check('choosing System removes the saved choice and follows the OS again', (await stored(page)) === null && (await themeAttr(page)) === null && (await bodyBg(page)) === OBSIDIAN && (await pressed(page)) === 'system')
    await page.context_.close()
  }

  // ── 5. No flash: the saved theme is applied before the app script runs
  {
    const page = await open('/', { colorScheme: 'light', blockApp: true, init: () => localStorage.setItem('nexaris:theme', 'dark') })
    check('with the app script blocked, the head script alone sets Dark and the dark background', (await themeAttr(page)) === 'dark' && (await bodyBg(page)) === OBSIDIAN, `${await themeAttr(page)} ${await bodyBg(page)}`)
    await page.context_.close()
    const sys = await open('/', { colorScheme: 'light', blockApp: true })
    check('with nothing saved the head script leaves System alone', (await themeAttr(sys)) === null && (await bodyBg(sys)) === MIST)
    await sys.context_.close()
    const junk = await open('/', { colorScheme: 'light', init: () => localStorage.setItem('nexaris:theme', 'purple') })
    check('a corrupt saved value is ignored (System)', (await themeAttr(junk)) === null && (await pressed(junk)) === 'system')
    await junk.context_.close()
  }

  // ── 6. Other tabs, blocked storage, keyboard ───────────────────────
  {
    const context = await browser.newContext({ viewport: VIEWPORTS.desktop, colorScheme: 'light' })
    const a = await newPage(context)
    await a.goto(site.url + '/')
    await a.waitForSelector('.site-header')
    const b = await newPage(context)
    await b.goto(site.url + '/')
    await b.waitForSelector('.site-header')
    await choose(a, 'dark')
    await b.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark', null, { timeout: 5000 }).catch(() => {})
    check('a change in one tab reaches another open tab', (await themeAttr(b)) === 'dark' && (await pressed(b)) === 'dark', `${await themeAttr(b)} ${await pressed(b)}`)
    await context.close()

    const blocked = await open('/', { colorScheme: 'light', init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked') } }) } })
    await choose(blocked, 'dark')
    check('with storage blocked the choice still applies now', (await themeAttr(blocked)) === 'dark' && (await bodyBg(blocked)) === OBSIDIAN)
    check('and the user is told it could not be saved', /could not be saved/.test(await blocked.locator('.toast').innerText()))
    check('without any script errors', blocked.errors.length === 0, blocked.errors.join('; '))
    await blocked.context_.close()

    const kb = await open('/', { colorScheme: 'light' })
    await kb.locator('[data-testid=theme-option-light]').focus()
    await kb.keyboard.press('Tab')
    check('Tab moves between the three theme buttons', await kb.evaluate(() => document.activeElement?.dataset.themeMode) === 'dark')
    await kb.keyboard.press('Enter')
    check('Enter selects Dark', (await themeAttr(kb)) === 'dark')
    await kb.keyboard.press('Tab')
    await kb.keyboard.press('Space')
    check('Space selects System', (await pressed(kb)) === 'system' && (await themeAttr(kb)) === null)
    const ring = await kb.evaluate(() => { const s = getComputedStyle(document.activeElement); return { style: s.outlineStyle, width: s.outlineWidth, colour: s.outlineColor } })
    check('the focused button has a visible focus ring', ring.style === 'solid' && parseFloat(ring.width) >= 2, JSON.stringify(ring))
    await kb.context_.close()
  }

  // ── 7. Licences page ────────────────────────────────────────────────
  {
    const page = await open('/')
    await page.locator('footer a', { hasText: 'Open-source licences' }).click()
    await page.waitForURL('**/licenses/')
    check('the footer link opens /licenses/', new URL(page.url()).pathname === '/licenses/' && (await page.locator('h1').innerText()) === 'Open-source licences')
    for (const id of ['mediabunny', 'inter', 'space-grotesk', 'ibm-plex-mono', 'lucide']) check(`entry shown: ${id}`, (await page.locator(`[data-testid=licence-${id}]`).count()) === 1)
    const entry = (id) => page.locator(`[data-testid=licence-${id}]`)
    check('Mediabunny: MPL-2.0, version, source link', /Mozilla Public License 2\.0/.test(await entry('mediabunny').innerText()) && /1\.66\.5/.test(await entry('mediabunny').innerText()) && (await entry('mediabunny').locator('a[href="https://github.com/Vanilagy/mediabunny"]').count()) === 1)
    for (const [id, file, marker] of [['mediabunny', 'mediabunny.txt', 'Mozilla Public License'], ['inter', 'OFL-Inter.txt', 'SIL OPEN FONT LICENSE Version 1.1'], ['space-grotesk', 'OFL-SpaceGrotesk.txt', 'SIL OPEN FONT LICENSE Version 1.1'], ['ibm-plex-mono', 'OFL-IBMPlexMono.txt', 'SIL OPEN FONT LICENSE Version 1.1'], ['lucide', 'lucide.txt', 'ISC License']]) {
      const response = await page.request.get(`${site.url}/licenses/${file}`)
      const body = await response.text()
      check(`${file}: reachable as plain text with the licence`, response.status() === 200 && /text\/plain/.test(response.headers()['content-type']) && body.includes(marker), String(response.status()))
      check(`${id}: the page links the plain file`, (await entry(id).locator(`a[href="/licenses/${file}"]`).count()) === 1)
      await entry(id).locator('summary').click()
      await page.waitForFunction((testid) => !/Loading/.test(document.querySelector(`[data-testid=licence-${testid}] pre`).textContent), id)
      const shown = await entry(id).locator('pre').textContent()
      check(`${id}: the full text is readable on the page, identical to the file`, shown.replace(/\s+/g, ' ').trim() === body.replace(/\s+/g, ' ').trim() && shown.length > (id === 'lucide' ? 3000 : 4000), `${shown.length} vs ${body.length}`)
    }
    const lucideText = await entry('lucide').locator('pre').textContent()
    check('Lucide: the full ISC text and the Feather MIT notice are readable on the page', /Permission to use, copy, modify, and\/or distribute/.test(lucideText) && /The MIT License \(MIT\)/.test(lucideText) && /Cole Bemis/.test(lucideText))
    check('IBM Plex Mono shows its Reserved Font Name notice', /Reserved Font Name "Plex"/.test(await entry('ibm-plex-mono').locator('pre').textContent()))
    check('the page and its licence texts caused no external requests or errors', page.external.length === 0 && page.errors.length === 0, page.external.join() + page.errors.join())
    await page.context_.close()

    const html = await readFile(path.join(DIST, 'licenses/index.html'), 'utf8')
    check('the static HTML of /licenses/ has the heading and a link to every licence text, without JavaScript', html.includes('<h1>Open-source licences</h1>') && ['mediabunny.txt', 'OFL-Inter.txt', 'OFL-SpaceGrotesk.txt', 'OFL-IBMPlexMono.txt', 'lucide.txt'].every((f) => html.includes(`href="/licenses/${f}"`)))
    check('and it is indexable', !html.includes('name="robots" content="noindex"'))
    const nojs = await browser.newContext({ javaScriptEnabled: false })
    const plain = await nojs.newPage()
    await plain.goto(site.url + '/licenses/')
    check('with JavaScript off the licence links are still on the page', (await plain.locator('a[href="/licenses/mediabunny.txt"]').count()) === 1 && (await plain.locator('a[href="/licenses/OFL-Inter.txt"]').count()) === 1)
    await nojs.close()
  }

  // ── 8. Contrast and accessibility in every theme ───────────────────
  {
    for (const scheme of ['light', 'dark']) {
      for (const [name, viewport] of [['desktop', VIEWPORTS.desktop], ['mobile', VIEWPORTS.mobile]]) {
        for (const route of ['/', '/convert/', '/edit/', '/favourites/', '/licenses/', '/tools/image-converter/', '/tools/video-compressor/', '/no-such-page/']) {
          const page = await open(route, { colorScheme: scheme, viewport })
          await choose(page, scheme) // an explicit choice, so both the chosen and the System paths are covered below
          await axe(page, `${route} ${scheme} ${name}`)
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
          check(`no horizontal scroll: ${route} ${scheme} ${name}`, overflow <= 0, String(overflow))
          await page.context_.close()
        }
      }
    }
    // System (no choice made) with each OS scheme.
    for (const scheme of ['light', 'dark']) {
      const page = await open('/tools/image-converter/', { colorScheme: scheme })
      await axe(page, `image converter, System with a ${scheme} OS`)
      await page.context_.close()
    }
    // A tool with a file, settings, a result and a blocked-state message, in both themes.
    for (const scheme of ['light', 'dark']) {
      const page = await open('/tools/image-converter/', { colorScheme: scheme })
      await choose(page, scheme)
      await page.setInputFiles('.dropzone-input', { name: 'photo.png', mimeType: 'image/png', buffer: makePng(320, 200) })
      await page.waitForSelector('.file-item')
      await axe(page, `image converter with a file, ${scheme}`)
      await page.locator('.run-button').click()
      await page.waitForSelector('.results:not([hidden])', { timeout: 60000 })
      await axe(page, `image converter with a result, ${scheme}`)
      await page.setInputFiles('.dropzone-input', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
      await page.waitForTimeout(400)
      await axe(page, `image converter with a validation message, ${scheme}`)
      await page.context_.close()
    }
    // The theme toggle itself at every width: visible, inside the viewport, big enough to tap.
    for (const width of [320, 375, 768, 1280]) {
      const page = await open('/', { viewport: { width, height: 800 } })
      if (await page.locator('[data-testid=menu-toggle]').isVisible()) await page.locator('[data-testid=menu-toggle]').click() // the toggle is inside the menu on narrow screens
      const box = await page.locator('[data-testid=theme-toggle]').boundingBox()
      check(`theme toggle is inside the viewport at ${width}px`, box && box.x >= 0 && box.x + box.width <= width && box.y >= 0, JSON.stringify(box))
      const smallest = await page.locator('.theme-option').evaluateAll((els) => Math.min(...els.map((e) => Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height))))
      check(`theme buttons are at least 32 px at ${width}px`, smallest >= 32, String(smallest))
      await page.context_.close()
    }
  }

  await browser.close()
  await site.close()
  exitCode = 0
} catch (error) {
  console.error(error)
}

const code = report('Design foundations tests')
process.exit(exitCode === 0 ? code : 1)
