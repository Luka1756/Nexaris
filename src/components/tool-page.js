import { getCategory } from '../tools/registry.js'
import { h } from '../utils/dom.js'
import { icon } from './icons.js'
import { createFavouriteButton } from './tool-card.js'

export const DEFAULT_PRIVACY =
  'Your files are processed in your browser on this device. They are not uploaded to a server.'

/**
 * The shared page for every tool: breadcrumb, title, description, privacy note, favourite button,
 * the workspace, and help (steps, FAQ, notes) from the registry.
 * `loadWorkspace` returns a Promise of the tool's element; it is shown after loading.
 */
export function createToolPage(tool, loadWorkspace) {
  const category = getCategory(tool.category)
  const workspace = h('section', { class: 'tool-workspace', 'aria-label': `${tool.name} workspace` },
    h('p', { class: 'tool-loading', role: 'status' }, 'Loading tool…'))

  loadWorkspace().then(
    (node) => workspace.replaceChildren(node),
    () => {
      workspace.replaceChildren(
        h('div', { class: 'callout callout-error', role: 'alert' }, icon('CircleAlert', 20),
          h('div', {}, h('p', { class: 'callout-title' }, 'This tool could not be loaded'),
            h('p', {}, 'Check your connection and reload the page to try again.'))))
    },
  )

  const help = tool.help ?? {}
  const faq = help.faq ?? []
  const notes = help.notes ?? []

  return h('div', { class: 'container page tool-page' },
    h('nav', { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
      h('ol', {},
        h('li', {}, h('a', { href: '/' }, 'Home')),
        h('li', {}, h('a', { href: category.path }, category.name)),
        h('li', {}, h('span', { 'aria-current': 'page' }, tool.name)))),
    h('header', { class: 'tool-header' },
      h('div', { class: 'tool-title' },
        h('span', { class: 'tool-title-icon' }, icon(tool.icon, 26)),
        h('div', {}, h('h1', {}, tool.name), h('p', { class: 'tool-description' }, tool.description))),
      createFavouriteButton(tool)),
    h('p', { class: 'tool-privacy' }, icon('ShieldCheck', 18), tool.privacy ?? DEFAULT_PRIVACY),
    workspace,
    h('section', { class: 'tool-help', 'aria-labelledby': 'help-heading' },
      h('h2', { id: 'help-heading' }, 'How it works'),
      h('ol', { class: 'help-steps' }, (help.steps ?? []).map((step) => h('li', {}, step))),
      notes.length ? h('ul', { class: 'help-notes' }, notes.map((note) => h('li', {}, note))) : null,
      faq.length
        ? h('div', { class: 'help-faq' }, h('h2', {}, 'Questions'),
            faq.map((item) => h('details', {}, h('summary', {}, item.q), h('p', {}, item.a))))
        : null))
}
