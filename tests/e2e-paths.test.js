import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

// On Windows, `new URL(import.meta.url).pathname` is "/C:/Users/...". Resolving that gives
// "C:\C:\Users\...". File URLs must be converted with fileURLToPath, which is correct everywhere.
test('test scripts never turn a file URL into a path with URL.pathname', async () => {
  const offenders = []
  for (const dir of [here, path.join(here, 'e2e'), path.join(here, 'helpers')]) {
    for (const name of await readdir(dir)) {
      if (!/\.(m?js)$/.test(name)) continue
      const source = await readFile(path.join(dir, name), 'utf8')
      if (name !== 'e2e-paths.test.js' && /new URL\([^)]*import\.meta\.url[^)]*\)\.pathname/.test(source)) offenders.push(name)
    }
  }
  assert.deepEqual(offenders, [], 'use fileURLToPath(import.meta.url) instead')
})

test('fileURLToPath round-trips a Windows drive path, URL.pathname does not', () => {
  const url = pathToFileURL('C:\\Users\\me\\nexaris\\tests\\e2e\\x.mjs', { windows: true })
  assert.equal(fileURLToPath(url, { windows: true }), 'C:\\Users\\me\\nexaris\\tests\\e2e\\x.mjs')
  assert.equal(url.pathname, '/C:/Users/me/nexaris/tests/e2e/x.mjs', 'the raw pathname has a leading slash before the drive')
  assert.equal(path.win32.resolve(fileURLToPath(url, { windows: true }), '..', '..', 'dist'), 'C:\\Users\\me\\nexaris\\tests\\dist')
})
