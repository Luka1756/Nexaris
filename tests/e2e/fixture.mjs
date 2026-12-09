// Tests what cannot be seen while every tool is "coming soon": tool-page generation,
// the canonical/sitemap output, links to available tools, and "Recently used".
//
// It builds a throwaway copy of the project in the OS temp folder with one tool marked
// available. Your working tree and registry are never modified.

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { buildFixture, createRecorder, VIEWPORTS, launchBrowser, newPage, serveStatic } from './harness.mjs'

const { check, report } = createRecorder()
let exitCode = 1
let fixture

try {
  fixture = await buildFixture(async ({ read, write }) => {
    const registry = await read('src/tools/registry.js')
    const start = registry.indexOf("id: 'image-to-pdf'")
    const flagAt = registry.indexOf("status: 'coming-soon'", start)
    if (start < 0 || flagAt < 0) throw new Error('fixture: could not find image-to-pdf in the registry')
    const flag = "status: 'coming-soon'"
    await write(
      'src/tools/registry.js',
      registry.slice(0, flagAt) +
        "status: 'available', help: { steps: ['Add an image.', 'Pick a format.', 'Download the result.'], faq: [{ q: 'Is it free?', a: 'Yes.' }] }" +
        registry.slice(flagAt + flag.length),
    )
    // A minimal tool module so the page has a workspace.
    await write(
      'src/tools/convert/image-to-pdf.js',
      "import { createFileWorkflow } from '../../components/tool/file-workflow.js'\n" +
        "export default createFileWorkflow({ accept: { extensions: ['png'], label: 'PNG images' }, runLabel: 'Go', process: async () => [] })\n",
    )
  })

  const dist = fixture.dist
  const toolHtml = await readFile(path.join(dist, 'tools/image-to-pdf/index.html'), 'utf8')
  const sitemap = await readFile(path.join(dist, 'sitemap.xml'), 'utf8')
  check('tool page is generated', toolHtml.includes('<title>Image to PDF – Nexaris</title>'))
  check('tool page has its own canonical', toolHtml.includes('<link rel="canonical" href="https://example.test/tools/image-to-pdf/" />'))
  check('sitemap lists the tool page', sitemap.includes('<loc>https://example.test/tools/image-to-pdf/</loc>'))
  check('sitemap still excludes favourites and 404', !sitemap.includes('favourites') && !sitemap.includes('404'))

  const site = await serveStatic(dist)
  const browser = await launchBrowser()
  const page = await newPage(await browser.newContext({ viewport: VIEWPORTS.desktop }))
  await page.goto(site.url + '/')
  await page.waitForSelector('#popular .tool-card')
  // The real site already has three available tools (Image Converter, Image Compressor, Image Resizer); the fixture makes Image to PDF the fourth.
  const hrefs = await page.locator('#popular .tool-card-title a').evaluateAll((links) => links.map((a) => a.getAttribute('href')))
  check('a tool that becomes available turns into a link', JSON.stringify(hrefs) === '["/tools/image-converter/","/tools/image-to-pdf/","/tools/image-compressor/","/tools/image-resizer/"]', hrefs.join())
  check('available tool has no Coming soon badge', (await page.locator('.tool-card', { hasText: 'Image to PDF' }).locator('.badge').count()) === 0)
  // Phase 3: the homepage no longer shows catalogue counts, so a tool becoming available changes no number on the page.
  check('making a tool available does not introduce a catalogue count', (await page.locator('.category-count').count()) === 0 && !/\d+ available/i.test(await page.locator('main').innerText()))
  check('no Recently used section before any use', !(await page.locator('#recent-heading').isVisible()))

  // Recents only ever show tools that exist and are available.
  await page.evaluate(() => localStorage.setItem('nexaris:recents', JSON.stringify(['pdf-merger', 'ghost', 'image-to-pdf'])))
  await page.reload()
  await page.waitForSelector('#popular .tool-card')
  check('Recently used appears once a tool was used', await page.locator('#recent-heading').isVisible())
  const recent = await page.locator('section[aria-labelledby=recent-heading] .tool-card-title').allTextContents()
  check('only available tools are listed there', JSON.stringify(recent) === '["Image to PDF"]', recent.join(','))
  await page.evaluate(() => localStorage.removeItem('nexaris:recents'))
  await page.reload()
  await page.waitForSelector('#popular .tool-card')
  check('Recently used hides again when empty', !(await page.locator('#recent-heading').isVisible()))

  await page.locator('#tool-search').fill('image to pdf')
  await page.keyboard.press('Enter')
  await page.waitForURL('**/tools/image-to-pdf/', { timeout: 5000 }).catch(() => {})
  check('Enter on an available search result navigates to it', new URL(page.url()).pathname === '/tools/image-to-pdf/', page.url())
  const response = await page.goto(site.url + '/tools/image-to-pdf/')
  check('generated tool page is served with 200', response.status() === 200)

  await browser.close()
  await site.close()
  exitCode = report('Fixture tests')
} catch (error) {
  console.error(error)
} finally {
  await fixture?.cleanup()
}
process.exit(exitCode)
