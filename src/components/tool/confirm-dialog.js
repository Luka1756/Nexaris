import { h } from '../../utils/dom.js'

/**
 * Asks the user to confirm an action in a modal <dialog> (focus is trapped and Escape cancels, both
 * handled by the browser). Resolves true if confirmed, false if cancelled in any way.
 * Focus returns to the element that was focused before.
 */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel' }) {
  return new Promise((resolve) => {
    const previous = document.activeElement
    const titleId = `dialog-title-${Math.random().toString(36).slice(2, 8)}`
    const cancel = h('button', { type: 'button', class: 'button button-secondary', value: 'cancel' }, cancelLabel)
    const confirm = h('button', { type: 'button', class: 'button button-primary', value: 'confirm' }, confirmLabel)
    const dialog = h(
      'dialog',
      { class: 'confirm-dialog', 'aria-labelledby': titleId },
      h('h2', { id: titleId }, title),
      h('p', {}, message),
      h('div', { class: 'confirm-dialog-actions' }, cancel, confirm),
    )

    let answer = false
    confirm.addEventListener('click', () => {
      answer = true
      dialog.close()
    })
    cancel.addEventListener('click', () => dialog.close())
    // A click on the backdrop targets the dialog element itself.
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close()
    })
    dialog.addEventListener('close', () => {
      dialog.remove()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
      resolve(answer)
    })

    document.body.append(dialog)
    dialog.showModal()
    // Cancel is the safe default for a destructive action.
    cancel.focus()
  })
}
