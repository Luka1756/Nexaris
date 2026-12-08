import { PRIMARY_NAV, TAGLINE } from '../site.js'
import { h } from '../utils/dom.js'
import { createWordmark } from './header.js'

// Footer link groups. Destinations come from PRIMARY_NAV, so the footer cannot drift from the header.
// There is no support or contact page or address yet, so none is shown.
const byId = (id) => PRIMARY_NAV.find((item) => item.id === id)
const GROUPS = [
  { id: 'explore', title: 'Explore', items: [byId('home'), byId('tools'), byId('favourites')] },
  { id: 'categories', title: 'Categories', items: [byId('convert'), byId('edit'), byId('create')] },
  // The licences page carries the notices (Mediabunny MPL-2.0, Lucide ISC, the OFL fonts) and the source links.
  { id: 'project', title: 'Project', items: [{ label: 'Open-source licences', href: '/licenses/' }] },
]

export function createFooter() {
  return h(
    'footer',
    { class: 'site-footer' },
    h(
      'div',
      { class: 'container' },
      h(
        'div',
        { class: 'footer-inner' },
        h(
          'div',
          { class: 'footer-about' },
          createWordmark(),
          h('p', { class: 'footer-tagline' }, TAGLINE),
          h(
            'p',
            { class: 'footer-privacy' },
            'Nexaris tools are built to run in your browser, so your files stay on your device unless a tool clearly says otherwise.',
          ),
        ),
        h(
          'nav',
          { class: 'footer-nav', 'aria-label': 'Footer' },
          GROUPS.map((group) =>
            h(
              'div',
              { class: 'footer-group' },
              h('p', { class: 'footer-heading', id: `footer-${group.id}` }, group.title),
              h(
                'ul',
                { 'aria-labelledby': `footer-${group.id}` },
                group.items.map((item) => h('li', {}, h('a', { href: item.path ?? item.href }, item.label))),
              ),
            ),
          ),
        ),
      ),
      h('p', { class: 'footer-legal' }, `© ${new Date().getFullYear()} Nexaris`),
    ),
  )
}
