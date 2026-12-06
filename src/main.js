import './style.css'
import { resolvePage } from './site.js'
import { createHeader } from './components/header.js'
import { createFooter } from './components/footer.js'
import { renderHomePage } from './pages/home.js'
import { renderCategoryPage } from './pages/category.js'
import { renderFavouritesPage } from './pages/favourites.js'
import { renderToolPage } from './pages/tool.js'
import { renderLicencesPage } from './pages/licenses.js'
import { renderNotFoundPage } from './pages/not-found.js'
import { h } from './utils/dom.js'
import { initTheme } from './utils/theme.js'

// One renderer per page kind. Tool pages exist only for tools marked 'available';
// the URL of any other tool resolves to the not-found page.
const renderers = {
  tool: renderToolPage,
  home: renderHomePage,
  category: renderCategoryPage,
  favourites: renderFavouritesPage,
  licenses: renderLicencesPage,
  'not-found': renderNotFoundPage,
}

initTheme() // applies the saved theme (the head script already did, before first paint)

const page = resolvePage(window.location.pathname)
const render = renderers[page.kind] ?? renderNotFoundPage

document.querySelector('#app').replaceChildren(
  h('a', { class: 'skip-link', href: '#main' }, 'Skip to main content'),
  createHeader(page),
  h('main', { id: 'main', tabindex: '-1' }, render(page)),
  createFooter(),
)
