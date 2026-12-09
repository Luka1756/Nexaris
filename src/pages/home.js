import { CATEGORIES, getPopularTools, getTool, isAvailable, toolPath } from '../tools/registry.js'
import { SITE_NAME, TAGLINE } from '../site.js'
import { createToolCard } from '../components/tool-card.js'
import { icon } from '../components/icons.js'
import { getRecents, onStorageChange } from '../utils/storage.js'
import { h } from '../utils/dom.js'

// The homepage is an editorial page, not a directory. It deliberately shows no catalogue counts
// (no "N tools", no "M available"): the full list belongs to the tools directory.

// Original geometric composition for the hero: nine square cells, decorative only.
// The shapes are drawn in CSS (see .hero-art in layout.css), so they follow the theme tokens.
const HERO_CELLS = ['quarter', 'disc', 'bars', 'square', 'half', 'dots', 'ring', 'triangle', 'stack']

function createHero(featured) {
  return h(
    'section',
    { class: 'hero' },
    h(
      'div',
      { class: 'container hero-inner' },
      h(
        'div',
        { class: 'hero-copy' },
        h('p', { class: 'eyebrow' }, 'Tools that run in your browser'),
        // The site name is visually hidden: the wordmark already shows it, but the heading
        // should still identify the site when read on its own (screen readers, outline views).
        h('h1', { class: 'hero-title' }, h('span', { class: 'sr-only' }, `${SITE_NAME}: `), TAGLINE),
        h(
          'p',
          { class: 'lead' },
          'Nexaris is a growing toolbox for converting, compressing, resizing and making files. Images and video work today; PDFs, audio and more are on the way.',
        ),
        h(
          'div',
          { class: 'hero-actions' },
          h('a', { class: 'button button-primary button-large', href: '#popular' }, 'Open the toolbox', icon('ArrowRight', 18)),
          h('a', { class: 'button button-secondary button-large', href: '#categories' }, 'Browse categories'),
        ),
        featured
          ? h('p', { class: 'hero-note' }, 'Or go straight to ', h('a', { href: toolPath(featured) }, featured.name), '.')
          : null,
      ),
      h(
        'div',
        { class: 'hero-art', 'aria-hidden': 'true' },
        HERO_CELLS.map((shape) => h('span', { class: `art-cell art-${shape}` })),
      ),
    ),
  )
}

function createDiscovery() {
  // Tools that work come first; the registry's own `popular` flag decides which tools appear.
  const tools = getPopularTools()
  const ordered = [...tools.filter(isAvailable), ...tools.filter((tool) => !isAvailable(tool))]
  return h(
    'section',
    { class: 'section discovery', id: 'popular', 'aria-labelledby': 'popular-heading' },
    h(
      'div',
      { class: 'container' },
      h(
        'div',
        { class: 'section-head' },
        h(
          'div',
          {},
          h('p', { class: 'eyebrow' }, 'The toolbox'),
          h('h2', { id: 'popular-heading' }, 'Pick a tool, get it done'),
        ),
        h('a', { class: 'view-all', href: '/tools/' }, 'View all', icon('ArrowRight', 18)),
      ),
      h('div', { class: 'grid discovery-grid' }, ordered.map((tool) => createToolCard(tool, { showCategory: true }))),
    ),
  )
}

function createCategories() {
  return h(
    'section',
    { class: 'section categories', id: 'categories', 'aria-labelledby': 'categories-heading' },
    h(
      'div',
      { class: 'container' },
      h(
        'div',
        { class: 'section-head' },
        h('div', {}, h('p', { class: 'eyebrow' }, 'Three ways in'), h('h2', { id: 'categories-heading' }, 'Start with what you want to do')),
      ),
      h(
        'div',
        { class: 'category-row' },
        CATEGORIES.map((category) =>
          h(
            'article',
            { class: `category-card category-${category.id}` },
            h('span', { class: 'category-art', 'aria-hidden': 'true' }),
            h('h3', {}, h('a', { href: category.path }, category.name)),
            h('p', { class: 'category-note' }, category.description),
            h('span', { class: 'category-go', 'aria-hidden': 'true' }, 'Explore', icon('ArrowRight', 18)),
          ),
        ),
      ),
    ),
  )
}

const STEPS = [
  ['Choose a tool', 'Pick the one that matches the job, or search from the top of any page.'],
  ['Add your files', 'Drag them in or choose them from your device. Set options if the tool has any.'],
  ['Download the result', 'Check the result, then save it. Nothing needs an account.'],
]

function createHowItWorks() {
  return h(
    'section',
    { class: 'section how', 'aria-labelledby': 'how-heading' },
    h(
      'div',
      { class: 'container how-inner' },
      h('div', { class: 'how-intro' }, h('p', { class: 'eyebrow' }, 'How it works'), h('h2', { id: 'how-heading' }, 'Three steps, no detours')),
      h(
        'ol',
        { class: 'steps' },
        STEPS.map(([title, text]) => h('li', {}, h('h3', {}, title), h('p', {}, text))),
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
      h(
        'div',
        { class: 'privacy-panel' },
        h('span', { class: 'privacy-icon', 'aria-hidden': 'true' }, icon('ShieldCheck', 28)),
        h(
          'div',
          {},
          h('h2', { id: 'privacy-heading' }, 'Your files stay on your device'),
          h(
            'p',
            {},
            'The tools that are available today read and process your files in your browser. Nothing is uploaded to a server. If a tool ever needs to send data anywhere, it says exactly what is sent and why before you use it.',
          ),
        ),
      ),
    ),
  )
}

function createClosing(featured) {
  return h(
    'section',
    { class: 'section closing', 'aria-labelledby': 'closing-heading' },
    h(
      'div',
      { class: 'container closing-inner' },
      h(
        'div',
        { class: 'closing-body' },
        h('h2', { id: 'closing-heading', class: 'closing-title' }, 'Make something small, quickly.'),
        h(
          'div',
          { class: 'hero-actions' },
          featured
            ? h('a', { class: 'button button-primary button-large', href: toolPath(featured) }, `Open ${featured.name}`, icon('ArrowRight', 18))
            : null,
          h('a', { class: 'button button-secondary button-large', href: '/tools/' }, 'View all tools'),
        ),
        h(
          'p',
          { class: 'closing-note' },
          'Nexaris is in early development. Tools are released one at a time, and anything marked “Coming soon” is not available yet.',
        ),
      ),
    ),
  )
}

// Shown only after a tool has actually been used in this browser. Never pre-filled.
function createRecentSection() {
  const section = h('section', { class: 'section recent', 'aria-labelledby': 'recent-heading' })

  function render() {
    const tools = getRecents().map(getTool).filter((tool) => tool && isAvailable(tool))
    section.hidden = tools.length === 0
    section.replaceChildren(
      h(
        'div',
        { class: 'container' },
        h('div', { class: 'section-head' }, h('h2', { id: 'recent-heading' }, 'Recently used')),
        h('div', { class: 'grid' }, tools.map((tool) => createToolCard(tool))),
      ),
    )
  }

  render()
  onStorageChange(render)
  return section
}

export function renderHomePage() {
  // The tool the page points at directly: the first popular tool that really works.
  const featured = getPopularTools().find(isAvailable)
  return h(
    'div',
    { class: 'home' },
    createHero(featured),
    createRecentSection(),
    createDiscovery(),
    createCategories(),
    createHowItWorks(),
    createPrivacy(),
    createClosing(featured),
  )
}
