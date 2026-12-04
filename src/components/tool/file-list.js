import { h } from '../../utils/dom.js'
import { formatBytes } from '../../utils/format.js'
import { icon } from '../icons.js'

const THUMBNAIL_MAX_BYTES = 25 * 1024 * 1024

/**
 * The list of files the user has added.
 * callbacks: onRemove(index), onMove(index, direction -1|1) (only used when `reorderable`).
 * `notes` (optional) is a Map of File -> [warning text] shown under the file's size.
 * Returns { element, render(files, { disabled, notes }) }. Thumbnails use blob URLs that are released on re-render.
 */
// A note under a file is a plain string (a warning, as before) or { text, kind }, where kind is
// 'info' (neutral facts about the file), 'warning' (amber) or 'error' (the file cannot be used).
const NOTE_ICONS = { info: 'Info', warning: 'TriangleAlert', error: 'CircleAlert' }

export function describeNote(note) {
  if (typeof note === 'string') return { text: note, kind: 'warning' }
  return { text: note.text, kind: NOTE_ICONS[note.kind] ? note.kind : 'warning' }
}

export function createFileList({ reorderable = false, onRemove, onMove, urls }) {
  const list = h('ul', { class: 'file-list', 'aria-label': 'Selected files' })
  const element = h('div', { class: 'file-list-wrap' }, list)
  const thumbnails = []

  function render(files, { disabled = false, notes = new Map() } = {}) {
    for (const url of thumbnails.splice(0)) urls.revoke(url)
    element.hidden = files.length === 0

    list.replaceChildren(
      ...files.map((file, index) => {
        const isImage = file.type.startsWith('image/') && file.size <= THUMBNAIL_MAX_BYTES
        const fileIcon = () => h('span', { class: 'file-icon' }, icon('File', 20))
        let visual = fileIcon()
        if (isImage) {
          const url = urls.create(file)
          thumbnails.push(url)
          visual = h('img', {
            class: 'file-thumb', src: url, alt: '', loading: 'lazy', decoding: 'async',
            // The browser cannot show every image type it is given (HEIC, TIFF, a damaged file): show the file icon instead of a broken image.
            onError: (event) => event.currentTarget.replaceWith(fileIcon()),
          })
        }
        const buttons = []
        if (reorderable && files.length > 1) {
          buttons.push(
            h('button', {
              type: 'button', class: 'icon-button', disabled: disabled || index === 0,
              'aria-label': `Move ${file.name} up`, onClick: () => onMove(index, -1),
            }, icon('ChevronUp', 18)),
            h('button', {
              type: 'button', class: 'icon-button', disabled: disabled || index === files.length - 1,
              'aria-label': `Move ${file.name} down`, onClick: () => onMove(index, 1),
            }, icon('ChevronDown', 18)),
          )
        }
        buttons.push(
          h('button', {
            type: 'button', class: 'icon-button', disabled,
            'aria-label': `Remove ${file.name}`, onClick: () => onRemove(index),
          }, icon('X', 18)),
        )
        return h(
          'li',
          { class: 'file-item', dataset: { fileName: file.name } },
          visual,
          h(
            'span',
            { class: 'file-meta' },
            h('span', { class: 'file-name', title: file.name }, file.name),
            h('span', { class: 'file-size' }, formatBytes(file.size)),
            ...(notes.get(file) ?? []).map((note) => {
              const { text, kind } = describeNote(note)
              return h('span', { class: `file-note file-note-${kind}`, role: kind === 'error' ? 'alert' : 'note' }, icon(NOTE_ICONS[kind], 14), text)
            }),
          ),
          h('span', { class: 'file-actions' }, buttons),
        )
      }),
    )
  }

  return { element, render }
}
