import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { ICON_NAMES } from '../src/components/icons.js'
import { CATEGORIES, TOOLS } from '../src/tools/registry.js'

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? sourceFiles(full) : full.endsWith('.js') ? [full] : []
  })
}

test('every icon referenced in the source or the registry is registered', () => {
  const known = new Set(ICON_NAMES)
  const used = new Set([...TOOLS.map((t) => t.icon), ...CATEGORIES.map((c) => c.icon)])
  for (const file of sourceFiles('src')) {
    for (const match of readFileSync(file, 'utf8').matchAll(/\bicon\(\s*'([A-Za-z0-9]+)'/g)) used.add(match[1])
  }
  const missing = [...used].filter((name) => !known.has(name))
  assert.deepEqual(missing, [])
})
