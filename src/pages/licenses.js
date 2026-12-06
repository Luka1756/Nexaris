import { LICENCES } from '../licenses.js'
import { h } from '../utils/dom.js'

// The full text is a plain file (always reachable, also without JavaScript). Opening a section here
// reads that same file from this site, once, so the text can be read in place.
function createLicenceText(entry) {
  const text = h('pre', { class: 'licence-text', tabindex: '0', 'aria-label': `${entry.name} licence text` }, 'Loading…')
  let loaded = false
  const details = h(
    'details',
    { class: 'licence-details', dataset: { testid: `licence-text-${entry.id}` } },
    h('summary', {}, 'Read the full licence text here'),
    text,
  )
  details.addEventListener('toggle', async () => {
    if (!details.open || loaded) return
    loaded = true
    try {
      const response = await fetch(entry.file)
      if (!response.ok) throw new Error(String(response.status))
      text.textContent = await response.text()
    } catch {
      loaded = false
      text.textContent = 'The licence text could not be loaded here. Use the link above to open it.'
    }
  })
  return details
}

function createEntry(entry) {
  return h(
    'article',
    { class: 'licence-entry', id: entry.id, dataset: { testid: `licence-${entry.id}` } },
    h('h2', {}, entry.name),
    h('p', {}, entry.use),
    h(
      'dl',
      { class: 'licence-facts' },
      h('dt', {}, 'Version'),
      h('dd', {}, entry.version),
      h('dt', {}, 'Licence'),
      h('dd', {}, entry.licence),
      h('dt', {}, 'Copyright'),
      h('dd', {}, entry.copyright),
      h('dt', {}, 'Source code'),
      h('dd', {}, h('a', { href: entry.source, rel: 'noopener' }, entry.source.replace('https://', ''))),
    ),
    h('p', {}, h('a', { href: entry.file }, `Open the ${entry.name} licence text as a plain file`)),
    createLicenceText(entry),
  )
}

export function renderLicencesPage() {
  return h(
    'div',
    { class: 'container page licences-page' },
    h('h1', {}, 'Open-source licences'),
    h(
      'p',
      { class: 'lead' },
      'Nexaris includes the open-source software and fonts below. Each one is used under its own licence, and each licence text is available here as a plain file.',
    ),
    LICENCES.map(createEntry),
  )
}
