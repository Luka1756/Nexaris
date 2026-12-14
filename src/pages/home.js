import { CATEGORIES, TOOLS, getCategory, getPopularTools, getTool, isAvailable } from '../tools/registry.js'
import { SITE_NAME, TAGLINE } from '../site.js'
import { createSearch } from '../components/search.js'
import { createToolCard } from '../components/tool-card.js'
import { icon } from '../components/icons.js'
import { getFavourites, getRecents, onStorageChange } from '../utils/storage.js'
import { h } from '../utils/dom.js'

// The homepage is a tool index with a voice, not a landing page: search and working tools come first.
// It deliberately shows no catalogue counts (no "N tools", no "M available").
//
// One drawn idea runs through the page: a single line that folds. It is the hero mark, the rail that links
// the sections, and the arrow on tool rows: a file's path from input to output. See home.css.

// Suggestions under the search. Each fills the search box with a word the registry already knows.
const SUGGESTIONS = ['png', 'compress', 'resize', 'mp4']

const SVG = 'http://www.w3.org/2000/svg'
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  node.append(...children)
  return node
}

// The ribbon: a hollow stroke that runs up, turns, runs down and turns again like an N, with the diagonal
// shown solid, as the back of the fold. Straight runs are exact; the bends are soft.
function createRibbon() {
  const path = 'M70 290 V120 C70 60 130 50 165 105 L285 255 C320 305 390 290 390 230 V40'
  return svg(
    'svg',
    { class: 'ribbon', viewBox: '0 0 460 330', 'aria-hidden': 'true', focusable: 'false' },
    svg('path', { class: 'ribbon-edge', d: path }),
    svg('path', { class: 'ribbon-fill', d: path }),
    svg('path', { class: 'ribbon-back', d: 'M165 105 L285 255' }),
  )
}

function createHero() {
  const search = createSearch({ variant: 'hero' })
  const suggestions = h(
    'div',
    { class: 'suggestions' },
    h('span', { class: 'suggestions-label' }, 'Try'),
    SUGGESTIONS.map((word) =>
      h(
        'button',
        {
          type: 'button',
          class: 'suggestion',
          onClick: () => {
            const input = search.querySelector('input')
            input.value = word
            input.focus()
            input.dispatchEvent(new Event('input', { bubbles: true }))
          },
        },
        word,
      ),
    ),
  )
  return h(
    'section',
    { class: 'hero' },
    h(
      'div',
      { class: 'container hero-inner' },
      h(
        'div',
        { class: 'hero-copy' },
        // The site name is visually hidden: the wordmark already shows it, but the heading
        // should still identify the site when read on its own (screen readers, outline views).
        h('h1', { class: 'hero-title' }, h('span', { class: 'sr-only' }, `${SITE_NAME}: `), TAGLINE),
        h('p', { class: 'lead' }, 'File tools that run in your browser. Your files stay on your device.'),
        h('div', { class: 'hero-search' }, search, suggestions),
      ),
      h('div', { class: 'hero-mark' }, createRibbon()),
    ),
  )
}

function sectionHead(id, title, extra) {
  return h('div', { class: 'section-head' }, h('h2', { id }, title), extra)
}

// Working tools the registry marks as popular. Coming-soon tools never appear here; they have their own section.
function createFeatured() {
  const tools = getPopularTools().filter(isAvailable)
  return h(
    'section',
    { class: 'section featured', id: 'popular', 'aria-labelledby': 'popular-heading' },
    h(
      'div',
      { class: 'container' },
      sectionHead('popular-heading', 'Popular tools', h('a', { class: 'view-all', href: '/tools/' }, 'View all', icon('ArrowRight', 18))),
      h('div', { class: 'tool-rows' }, tools.map((tool) => createToolCard(tool, { showCategory: true, showFormats: true }))),
    ),
  )
}

// A strip of tools that only exists when it has something in it. `pick` returns the tools to show.
function createStrip({ className, headingId, title, pick }) {
  const section = h('section', { class: `section strip ${className}`, 'aria-labelledby': headingId })
  function render() {
    const tools = pick()
    section.hidden = tools.length === 0
    section.replaceChildren(
      h(
        'div',
        { class: 'container' },
        sectionHead(headingId, title),
        h('div', { class: 'tool-rows' }, tools.map((tool) => createToolCard(tool))),
      ),
    )
  }
  render()
  onStorageChange(render)
  return section
}

const availableTools = (ids) => ids.map(getTool).filter((tool) => tool && isAvailable(tool))

function createCategories() {
  return h(
    'section',
    { class: 'section categories', id: 'categories', 'aria-labelledby': 'categories-heading' },
    h(
      'div',
      { class: 'container' },
      sectionHead('categories-heading', 'Browse by task'),
      h(
        'div',
        { class: 'category-row' },
        CATEGORIES.map((category) =>
          h(
            'article',
            { class: `category-card category-${category.id}` },
            h('span', { class: 'category-icon', 'aria-hidden': 'true' }, icon(category.icon, 22)),
            h('h3', {}, h('a', { href: category.path }, category.name)),
            h('p', { class: 'category-note' }, category.description),
          ),
        ),
      ),
    ),
  )
}

// Working tools that are not featured above.
function createMore() {
  const featured = new Set(getPopularTools().map((tool) => tool.id))
  const tools = TOOLS.filter((tool) => isAvailable(tool) && !featured.has(tool.id))
  if (tools.length === 0) return null
  return h(
    'section',
    { class: 'section more', 'aria-labelledby': 'more-heading' },
    h(
      'div',
      { class: 'container' },
      sectionHead('more-heading', 'More tools'),
      h('div', { class: 'tool-rows' }, tools.map((tool) => createToolCard(tool, { showCategory: true, showFormats: true }))),
    ),
  )
}

// Everything that is listed but not built yet, kept apart from the working tools and grouped by category.
function createComingSoon() {
  const groups = CATEGORIES.map((category) => ({ category, tools: TOOLS.filter((tool) => tool.category === category.id && !isAvailable(tool)) })).filter((group) => group.tools.length)
  if (groups.length === 0) return null
  return h(
    'section',
    { class: 'section coming-soon', id: 'coming-soon', 'aria-labelledby': 'soon-heading' },
    h(
      'div',
      { class: 'container' },
      sectionHead('soon-heading', 'Coming soon'),
      h('p', { class: 'soon-note' }, 'These are planned and do not work yet.'),
      h(
        'div',
        { class: 'soon-groups' },
        groups.map(({ category, tools }) =>
          h(
            'div',
            { class: 'soon-group' },
            h('h3', {}, getCategory(category.id).name),
            h('ul', {}, tools.map((tool) => h('li', {}, h('span', { class: 'soon-name' }, tool.name), h('span', { class: 'badge' }, 'Coming soon')))),
          ),
        ),
      ),
    ),
  )
}

function createPrivacy() {
  return h(
    'section',
    { class: 'section privacy', 'aria-labelledby': 'privacy-heading' },
    h(
      'div',
      { class: 'container' },
      h('h2', { id: 'privacy-heading' }, 'Your files stay on your device'),
      h(
        'p',
        {},
        'Every tool that works today processes your files in your browser. They are not uploaded. Your browser downloads the page and its code, and nothing of yours goes back. A tool that needed to send a file elsewhere would say so before you used it.',
      ),
    ),
  )
}

export function renderHomePage() {
  return h(
    'div',
    { class: 'home' },
    createHero(),
    h(
      'div',
      { class: 'home-flow' },
      createFeatured(),
      createStrip({ className: 'favourites', headingId: 'favourites-heading', title: 'Your favourites', pick: () => availableTools(getFavourites()) }),
      createStrip({ className: 'recent', headingId: 'recent-heading', title: 'Recently used', pick: () => availableTools(getRecents()) }),
      createCategories(),
      createMore(),
      createComingSoon(),
      createPrivacy(),
    ),
  )
}
