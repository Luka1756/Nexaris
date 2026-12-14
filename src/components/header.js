import { PRIMARY_NAV } from '../site.js'
import { h } from '../utils/dom.js'
import { icon } from './icons.js'
import { createSearch } from './search.js'
import { createThemeToggle } from './theme-toggle.js'

export const createWordmark = () => h('a', { class: 'wordmark', href: '/', 'aria-label': 'Nexaris home' }, 'Nex', h('span', {}, 'aris'))

// Must match the breakpoint in layout.css where the menu becomes the inline header navigation.
const DESKTOP = '(min-width: 72rem)'

/**
 * Global header. One DOM, two layouts:
 *   - wide (72rem and up): wordmark, navigation, search and theme selector in one row;
 *   - narrower: wordmark, search and a menu button in one row. The menu is a panel under the header
 *     holding the navigation and the theme selector. It is a disclosure (button + aria-expanded), not a
 *     dialog: Tab moves from the button into the links, Escape closes it and returns focus to the button,
 *     and it also closes after following a link, on a click elsewhere, when focus leaves the header,
 *     when the search is used, and when the window grows to the wide layout.
 * DOM order is the keyboard order: wordmark, menu button, navigation, theme, search.
 */
export function createHeader(page) {
  const menuId = 'site-menu'

  const nav = h(
    'nav',
    { class: 'site-nav', 'aria-label': 'Main' },
    h(
      'ul',
      {},
      PRIMARY_NAV.map((item) =>
        h(
          'li',
          {},
          h('a', { href: item.path, 'aria-current': item.id === page.id ? 'page' : item.id === page.navId ? 'true' : null }, item.label),
        ),
      ),
    ),
  )

  const menu = h(
    'div',
    { id: menuId, class: 'header-menu', dataset: { testid: 'site-menu' } },
    nav,
    h('div', { class: 'menu-theme' }, h('p', { class: 'menu-label', 'aria-hidden': 'true' }, 'Theme'), createThemeToggle()),
  )

  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'menu-toggle',
      'aria-controls': menuId,
      'aria-expanded': 'false',
      'aria-label': 'Menu',
      dataset: { testid: 'menu-toggle' },
    },
    icon('Menu', 20),
  )

  // The homepage carries the one search in its hero, so the header omits it there (ids must stay unique).
  const search = page.id === 'home' ? null : createSearch()
  const header = h('header', { class: 'site-header' }, h('div', { class: 'container header-inner' }, createWordmark(), search, toggle, menu))

  const isOpen = () => menu.classList.contains('is-open')
  function setOpen(open) {
    menu.classList.toggle('is-open', open)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.replaceChildren(icon(open ? 'X' : 'Menu', 20))
  }

  toggle.addEventListener('click', () => setOpen(!isOpen()))
  menu.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a')) setOpen(false)
  })
  header.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) {
      setOpen(false)
      toggle.focus()
    }
  })
  header.addEventListener('focusout', (event) => {
    if (isOpen() && event.relatedTarget instanceof Node && !header.contains(event.relatedTarget)) setOpen(false)
  })
  search?.addEventListener('focusin', () => setOpen(false))
  document.addEventListener('click', (event) => {
    // composedPath, not contains(target): the toggle swaps its icon, so the clicked node may already be detached.
    if (isOpen() && !event.composedPath().includes(header)) setOpen(false)
  })
  window.matchMedia(DESKTOP).addEventListener('change', (event) => {
    if (event.matches) setOpen(false)
  })

  return header
}
