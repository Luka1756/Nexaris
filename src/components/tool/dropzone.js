import { h } from '../../utils/dom.js'
import { acceptAttribute, describeAccept } from '../../utils/files.js'
import { icon } from '../icons.js'

let documentGuardInstalled = false

// Dropping a file outside the drop zone would make the browser navigate away to the file and lose
// the user's work. Cancel the default for file drags everywhere; the drop zone handles its own drops.
function installDocumentGuard() {
  if (documentGuardInstalled) return
  documentGuardInstalled = true
  const hasFiles = (event) => Array.from(event.dataTransfer?.types ?? []).includes('Files')
  for (const type of ['dragover', 'drop']) {
    document.addEventListener(type, (event) => {
      if (hasFiles(event)) event.preventDefault()
    })
  }
}

/**
 * Drop zone with a real "Choose files" button (keyboard and screen reader friendly).
 * onFiles(File[]) is called for both drops and the file picker.
 * Returns { element, setDisabled(bool), openPicker() }.
 */
export function createDropzone({ accept, multiple = true, onFiles, hint = '' }) {
  installDocumentGuard()

  const noun = multiple ? 'files' : 'a file'
  const input = h('input', {
    type: 'file',
    class: 'dropzone-input',
    hidden: true,
    multiple,
    accept: acceptAttribute(accept) || null,
    'aria-hidden': 'true',
    tabindex: '-1',
  })
  const button = h(
    'button',
    { type: 'button', class: 'button button-primary', onClick: () => input.click() },
    icon('Upload', 18),
    multiple ? 'Choose files' : 'Choose a file',
  )
  const element = h(
    'div',
    { class: 'dropzone', role: 'group', 'aria-label': 'Add files' },
    h('span', { class: 'dropzone-icon' }, icon('Upload', 28)),
    h('p', { class: 'dropzone-title' }, `Drag and drop ${noun} here`),
    h('p', { class: 'dropzone-or' }, 'or'),
    button,
    h('p', { class: 'dropzone-hint' }, [`Accepted: ${describeAccept(accept)}.`, hint ? ` ${hint}` : '']),
    input,
  )

  let disabled = false
  let depth = 0

  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? [])
    // Clear the value so choosing the same file again still fires `change`.
    input.value = ''
    if (!disabled && files.length > 0) onFiles(files)
  })

  element.addEventListener('dragenter', (event) => {
    event.preventDefault()
    depth++
    if (!disabled) element.classList.add('is-dragover')
  })
  element.addEventListener('dragover', (event) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
  })
  element.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1)
    if (depth === 0) element.classList.remove('is-dragover')
  })
  element.addEventListener('drop', (event) => {
    event.preventDefault()
    depth = 0
    element.classList.remove('is-dragover')
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (!disabled && files.length > 0) onFiles(files)
  })

  return {
    element,
    openPicker: () => input.click(),
    setDisabled(value) {
      disabled = value
      button.disabled = value
      element.classList.toggle('is-disabled', value)
      if (value) element.classList.remove('is-dragover')
    },
  }
}
