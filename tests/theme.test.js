import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'

// Browser stand-ins: localStorage, a <html> element with attributes, and window events.
const store = new Map()
let storageBlocked = false
globalThis.localStorage = {
  getItem: (key) => {
    if (storageBlocked) throw new Error('blocked')
    return store.has(key) ? store.get(key) : null
  },
  setItem: (key, value) => {
    if (storageBlocked) throw new Error('blocked')
    store.set(key, String(value))
  },
  removeItem: (key) => {
    if (storageBlocked) throw new Error('blocked')
    store.delete(key)
  },
}
const attributes = new Map()
globalThis.document = {
  documentElement: {
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    getAttribute: (name) => attributes.get(name) ?? null,
  },
}
globalThis.window = new EventTarget()
globalThis.CustomEvent = class extends Event {}

const theme = await import('../src/utils/theme.js')
const { THEME_BOOT_SCRIPT, THEME_KEY } = await import('../src/utils/theme-boot.js')

beforeEach(() => {
  store.clear()
  attributes.clear()
  storageBlocked = false
})

test('parseMode: only light and dark are choices; everything else is System', () => {
  assert.equal(theme.parseMode('light'), 'light')
  assert.equal(theme.parseMode('dark'), 'dark')
  for (const value of ['system', '', null, undefined, 'LIGHT', 'auto', '{"a":1}', 5]) assert.equal(theme.parseMode(value), 'system')
})

test('resolveTheme: System follows the operating system, a choice wins over it', () => {
  assert.equal(theme.resolveTheme('system', true), 'dark')
  assert.equal(theme.resolveTheme('system', false), 'light')
  assert.equal(theme.resolveTheme('light', true), 'light')
  assert.equal(theme.resolveTheme('dark', false), 'dark')
})

test('the default is System when nothing is saved', () => {
  assert.equal(theme.DEFAULT_MODE, 'system')
  assert.equal(theme.getThemeMode(), 'system')
  theme.applyTheme(theme.getThemeMode())
  assert.equal(attributes.has('data-theme'), false, 'no data-theme: the CSS follows the system')
})

test('choosing Dark or Light saves it and sets data-theme', () => {
  assert.equal(theme.setThemeMode('dark'), true)
  assert.equal(store.get(THEME_KEY), 'dark')
  assert.equal(attributes.get('data-theme'), 'dark')
  assert.equal(theme.getThemeMode(), 'dark')
  theme.setThemeMode('light')
  assert.equal(attributes.get('data-theme'), 'light')
  assert.equal(store.get(THEME_KEY), 'light')
})

test('choosing System removes the saved key and the attribute', () => {
  theme.setThemeMode('dark')
  theme.setThemeMode('system')
  assert.equal(store.has(THEME_KEY), false)
  assert.equal(attributes.has('data-theme'), false)
  assert.equal(theme.getThemeMode(), 'system')
})

test('an invalid mode is treated as System, and a corrupt stored value is ignored', () => {
  theme.setThemeMode('purple')
  assert.equal(theme.getThemeMode(), 'system')
  store.set(THEME_KEY, '{not valid')
  assert.equal(theme.getThemeMode(), 'system')
  theme.applyTheme(theme.getThemeMode())
  assert.equal(attributes.has('data-theme'), false)
})

test('blocked storage: the choice still applies for this page view and reports it was not saved', () => {
  storageBlocked = true
  assert.equal(theme.getThemeMode(), theme.getThemeMode()) // does not throw
  assert.equal(theme.setThemeMode('dark'), false)
  assert.equal(attributes.get('data-theme'), 'dark')
  assert.equal(theme.getThemeMode(), 'dark', 'remembered for the session')
  theme.setThemeMode('system')
  assert.equal(attributes.has('data-theme'), false)
})

test('setThemeMode announces the change so every toggle can update', () => {
  let calls = 0
  const stop = theme.onThemeChange(() => calls++)
  theme.setThemeMode('dark')
  theme.setThemeMode('system')
  stop()
  theme.setThemeMode('light')
  assert.equal(calls, 2)
})

test('initTheme applies the saved choice and follows other tabs through the storage event', () => {
  store.set(THEME_KEY, 'dark')
  theme.initTheme()
  assert.equal(attributes.get('data-theme'), 'dark')
  store.set(THEME_KEY, 'light')
  window.dispatchEvent(Object.assign(new Event('storage'), { key: THEME_KEY }))
  assert.equal(attributes.get('data-theme'), 'light')
  store.delete(THEME_KEY)
  window.dispatchEvent(Object.assign(new Event('storage'), { key: THEME_KEY }))
  assert.equal(attributes.has('data-theme'), false)
  store.set(THEME_KEY, 'dark')
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'nexaris:favourites' }))
  assert.equal(attributes.has('data-theme'), false, 'unrelated keys are ignored')
})

// The inline head script must give the same answer as applyTheme(getThemeMode()) for every stored value.
test('the pre-paint boot script agrees with the theme module for every stored value', () => {
  for (const stored of ['light', 'dark', 'system', 'weird', '', null]) {
    store.clear()
    attributes.clear()
    if (stored !== null) store.set(THEME_KEY, stored)
    vm.runInNewContext(THEME_BOOT_SCRIPT, { localStorage, document })
    const fromBoot = attributes.get('data-theme') ?? null
    attributes.clear()
    theme.applyTheme(theme.getThemeMode())
    assert.equal(fromBoot, attributes.get('data-theme') ?? null, `stored value ${JSON.stringify(stored)}`)
  }
})

test('the boot script never throws when storage is blocked', () => {
  storageBlocked = true
  assert.doesNotThrow(() => vm.runInNewContext(THEME_BOOT_SCRIPT, { localStorage, document }))
  assert.equal(attributes.has('data-theme'), false)
})

test('the boot script is small, plain, and uses the shared key', () => {
  assert.ok(THEME_BOOT_SCRIPT.length < 250, `${THEME_BOOT_SCRIPT.length} characters`)
  assert.ok(THEME_BOOT_SCRIPT.includes(THEME_KEY))
  assert.doesNotMatch(THEME_BOOT_SCRIPT, /=>|`|\bconst\b|\blet\b/)
})
