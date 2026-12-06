// Shared helpers for the browser tests: a production-like static server,
// Chrome launching, and a tiny pass/fail recorder.

import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright-core'

const require = createRequire(import.meta.url)

export const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8')

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
  '.wasm': 'application/wasm', // WebAssembly.instantiateStreaming refuses any other type
}

/**
 * Serves a built site the way static hosting does: directory index files, a redirect to the
 * trailing-slash form, and a real 404 status with 404.html for unknown paths.
 * Listens on a free port. Returns { url, close }.
 */
export async function serveStatic(root) {
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost')
    let file = path.join(root, decodeURIComponent(url.pathname))
    if (!file.startsWith(root)) return response.writeHead(403).end()
    try {
      let info = await stat(file)
      if (info.isDirectory()) {
        if (!url.pathname.endsWith('/')) return response.writeHead(301, { Location: `${url.pathname}/` }).end()
        file = path.join(file, 'index.html')
        info = await stat(file)
      }
      response.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream' })
      response.end(await readFile(file))
    } catch {
      // A root without a 404.html (a plain folder of source files) still answers with a plain 404.
      const page = await readFile(path.join(root, '404.html')).catch(() => null)
      response.writeHead(404, { 'Content-Type': page ? CONTENT_TYPES['.html'] : 'text/plain' })
      response.end(page ?? 'Not found')
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

/**
 * Launches the locally installed Google Chrome (no browser download needed).
 * Set CHROME_PATH to use a different Chrome/Chromium executable.
 */
export function launchBrowser() {
  const asRoot = typeof process.getuid === 'function' && process.getuid() === 0
  return chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: asRoot ? ['--no-sandbox'] : [],
  })
}

export function createRecorder() {
  let passed = 0
  const failures = []
  return {
    check(name, ok, detail = '') {
      if (ok) passed++
      else failures.push(detail === '' ? name : `${name} -> ${detail}`)
    },
    get passed() {
      return passed
    },
    get failures() {
      return failures
    },
    /** Prints the summary and returns the process exit code. */
    report(label) {
      console.log(`${label}: ${passed} passed, ${failures.length} failed`)
      for (const failure of failures) console.log(`  FAIL ${failure}`)
      return failures.length === 0 ? 0 : 1
    },
  }
}

export const VIEWPORTS = {
  mobile: { width: 375, height: 812 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 800 },
}

export async function newPage(context) {
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (error) => page.errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') page.errors.push(message.text())
  })
  return page
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * Builds a throwaway copy of the project in the OS temp folder and returns { dist, write, cleanup }.
 * `prepare({ read, write, dir })` may change files in the COPY before the build (e.g. mark a tool
 * available or add a test-only tool module). The working tree is never modified.
 */
export async function buildFixture(prepare, { siteUrl = 'https://example.test' } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nexaris-fixture-'))
  for (const entry of ['build', 'src', 'public', 'index.html', 'package.json', 'site.config.js', 'vite.config.js']) {
    await cp(path.join(repoRoot, entry), path.join(dir, entry), { recursive: true })
  }
  await symlink(path.join(repoRoot, 'node_modules'), path.join(dir, 'node_modules'), 'junction')
  const read = (file) => readFile(path.join(dir, file), 'utf8')
  const write = async (file, content) => {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true })
    await writeFile(path.join(dir, file), content)
  }
  await prepare({ read, write, dir })
  execFileSync(process.execPath, [path.join(dir, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: dir,
    env: { ...process.env, SITE_URL: siteUrl },
    stdio: 'pipe',
  })
  return { dist: path.join(dir, 'dist'), read, cleanup: () => rm(dir, { recursive: true, force: true }) }
}
