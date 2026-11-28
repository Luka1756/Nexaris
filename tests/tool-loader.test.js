import test from 'node:test'
import assert from 'node:assert/strict'
import { toolModulePath, findToolLoader } from '../src/tools/loader.js'

test('tool module path follows category/id convention', () => {
  assert.equal(toolModulePath({ category: 'edit', id: 'image-compressor' }), './edit/image-compressor.js')
})

test('findToolLoader returns the loader or null', () => {
  const loader = () => Promise.resolve({})
  const modules = { './edit/image-compressor.js': loader }
  assert.equal(findToolLoader({ category: 'edit', id: 'image-compressor' }, modules), loader)
  assert.equal(findToolLoader({ category: 'edit', id: 'missing' }, modules), null)
})
