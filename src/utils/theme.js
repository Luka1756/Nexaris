// Theme preference: Light, Dark or System (the default).
//
//   - The choice lives in localStorage under THEME_KEY ('light' or 'dark'); System means no key.
//   - It is applied as data-theme on <html>. With no attribute the CSS follows the operating system
//     (prefers-color-scheme), including live changes, with no JavaScript involved.
//   - If storage is blocked (private modes), the choice still applies for this page view and
//     setThemeMode() reports that it could not be saved. Stored data is validated on every read.
//   - Another tab changing the choice is picked up through the storage event.

import { THEME_KEY } from './theme-boot.js'

export { THEME_KEY }
export const THEME_MODES = ['light', 'dark', 'system']
export const DEFAULT_MODE = 'system'
export const THEME_CHANGE_EVENT = 'nexaris:theme-change'

/** Anything that is not exactly 'light' or 'dark' is System. */
export const parseMode = (value) => (value === 'light' || value === 'dark' ? value : DEFAULT_MODE)

/** The theme actually shown for a mode, given whether the system prefers dark. */
export const resolveTheme = (mode, systemPrefersDark) =>
  mode === 'system' ? (systemPrefersDark ? 'dark' : 'light') : mode

let sessionMode = null // used only when storage cannot be read

export function getThemeMode() {
  try {
    return parseMode(localStorage.getItem(THEME_KEY))
  } catch {
    return sessionMode ?? DEFAULT_MODE
  }
}

export function applyTheme(mode) {
  const root = document.documentElement
  if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode)
  else root.removeAttribute('data-theme')
}

/** Saves and applies a mode. Returns false if it could not be saved (it is still applied now). */
export function setThemeMode(mode) {
  const next = parseMode(mode)
  sessionMode = next
  let saved = true
  try {
    if (next === 'system') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, next)
  } catch {
    saved = false
  }
  applyTheme(next)
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT))
  return saved
}

/** Applies the stored choice and follows changes made in other tabs. Call once at start-up. */
export function initTheme() {
  applyTheme(getThemeMode())
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== THEME_KEY) return
    applyTheme(getThemeMode())
    window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT))
  })
}

export function onThemeChange(callback) {
  window.addEventListener(THEME_CHANGE_EVENT, callback)
  return () => window.removeEventListener(THEME_CHANGE_EVENT, callback)
}
