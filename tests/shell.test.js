import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PRIMARY_NAV, getPages, resolvePage } from '../src/site.js'

test('primary navigation is Home, Convert, Edit, Create, Favourites, All Tools in that order', () => {
  assert.deepEqual(PRIMARY_NAV.map((item) => item.label), ['Home', 'Convert', 'Edit', 'Create', 'Favourites', 'All Tools'])
  assert.equal(PRIMARY_NAV.at(-1).path, '/tools/')
  for (const item of PRIMARY_NAV) assert.match(item.path, /^\/([a-z-]+\/)?$/)
})

test('every navigation label is free of tool counts', () => {
  for (const item of PRIMARY_NAV) assert.doesNotMatch(item.label, /\d/)
})

test('the existing pages still resolve, and the directory page is not registered yet', () => {
  for (const path of ['/', '/convert/', '/edit/', '/create/', '/favourites/', '/licenses/']) assert.ok(resolvePage(path), path)
  assert.ok(getPages().length > 0)
  assert.ok(!getPages().some((page) => page.path === '/tools/'), 'the /tools/ page belongs to a later phase')
})

test('the footer links the required destinations and invents no contact details', async () => {
  const source = await readFile(new URL('../src/components/footer.js', import.meta.url), 'utf8')
  for (const id of ["'home'", "'tools'", "'favourites'", "'convert'", "'edit'", "'create'"]) assert.ok(source.includes(id), id)
  assert.match(source, /href: '\/licenses\/'/)
  assert.doesNotMatch(source, /mailto:|https?:\/\/|tel:/)
})
