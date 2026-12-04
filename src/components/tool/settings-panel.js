import { h } from '../../utils/dom.js'

/**
 * Settings fields for a tool. A field is one of:
 *   { id, type: 'select',   label, options: [{ value, label }], default }
 *   { id, type: 'radio',    label, options: [{ value, label }], default }
 *   { id, type: 'range',    label, min, max, step, default, format?(value) }
 *   { id, type: 'number',   label, min?, max?, step?, default?, required?, unit? }
 *   { id, type: 'text',     label, default?, required?, placeholder?, maxLength? }
 *   { id, type: 'checkbox', label, default }
 * Every field may also have: help (text under the field, or a function of the values returning text), showWhen(values) (hide it otherwise, and
 * skip its validation), validate(value, values) (return an error message or ''/null).
 *
 * Returns { element, getValues(), setValues(patch), setOptions(id, options), isValid(), validate(), setDisabled(bool) }.
 *   setValues(patch): sets fields from code (a number as a number, null empties it); does not call onChange
 * onChange(values, changedId) is called when the user changes a field.
 *   getValues():  { [id]: value }  (numbers are numbers, empty numbers are null)
 *   isValid():    checks visible fields without showing messages
 *   validate():   checks visible fields and shows messages; returns the list of errors
 */
export function createSettingsPanel(fields, { onChange = () => {}, title = 'Settings' } = {}) {
  const rows = new Map()
  const touched = new Set()
  let uid = 0

  const readValue = (field, control) => {
    if (field.type === 'checkbox') return control.checked
    if (field.type === 'range') return Number(control.value)
    if (field.type === 'number') return control.value.trim() === '' ? null : Number(control.value)
    if (field.type === 'radio') return control.querySelector('input:checked')?.value ?? field.default
    return control.value
  }

  const values = () => Object.fromEntries(fields.map((f) => [f.id, readValue(f, rows.get(f.id).control)]))

  function errorFor(field, all) {
    const value = all[field.id]
    if (field.type === 'number') {
      if (value === null) return field.required ? `Enter a value for ${field.label.toLowerCase()}.` : field.validate?.(value, all) || ''
      if (!Number.isFinite(value)) return 'Enter a number.'
      if (field.min !== undefined && value < field.min) return `Must be at least ${field.min}.`
      if (field.max !== undefined && value > field.max) return `Must be at most ${field.max}.`
      if (field.integer && !Number.isInteger(value)) return 'Enter a whole number.'
    }
    if (field.type === 'text' && field.required && value.trim() === '') {
      return `Enter a value for ${field.label.toLowerCase()}.`
    }
    return field.validate?.(value, all) || ''
  }

  const isVisible = (field, all) => !field.showWhen || Boolean(field.showWhen(all))

  function refresh({ showAll = false } = {}) {
    const all = values()
    const errors = []
    for (const field of fields) {
      const row = rows.get(field.id)
      const visible = isVisible(field, all)
      row.wrapper.hidden = !visible
      const message = visible ? errorFor(field, all) : ''
      if (message) errors.push({ id: field.id, message })
      const show = message && (showAll || touched.has(field.id))
      row.error.textContent = show ? message : ''
      row.error.hidden = !show
      const target = row.control.matches?.('input, select') ? row.control : row.control.querySelector('input')
      if (show) target.setAttribute('aria-invalid', 'true')
      else target.removeAttribute('aria-invalid')
      if (typeof field.help === 'function') {
        const text = visible ? field.help(all) : ''
        row.help.textContent = text
        row.help.hidden = !text
      }
      if (field.type === 'range') row.output.textContent = (field.format ?? String)(all[field.id])
    }
    return errors
  }

  function build(field) {
    uid++
    const id = `setting-${field.id}-${uid}`
    const errorId = `${id}-error`
    const helpId = `${id}-help`
    const describedBy = [field.help ? helpId : '', errorId].filter(Boolean).join(' ')
    let control
    let output = null
    let labelNode

    const onInput = () => {
      touched.add(field.id)
      refresh()
      onChange(values(), field.id)
    }

    if (field.type === 'select') {
      control = h('select', { id, class: 'field-input', 'aria-describedby': describedBy, onChange: onInput },
        field.options.map((o) => h('option', { value: o.value }, o.label)))
      control.value = String(field.default ?? field.options[0].value)
      labelNode = h('label', { for: id, class: 'field-label' }, field.label)
    } else if (field.type === 'radio') {
      control = h('div', { class: 'field-radios', role: 'radiogroup', 'aria-labelledby': `${id}-legend`, 'aria-describedby': describedBy },
        field.options.map((o) => {
          const input = h('input', {
            type: 'radio', name: id, value: o.value, checked: String(o.value) === String(field.default ?? field.options[0].value),
            onChange: onInput,
          })
          return h('label', { class: 'field-radio' }, input, h('span', {}, o.label))
        }))
      labelNode = h('span', { id: `${id}-legend`, class: 'field-label' }, field.label)
    } else if (field.type === 'range') {
      control = h('input', {
        id, type: 'range', class: 'field-range', min: field.min, max: field.max, step: field.step ?? 1,
        value: field.default, 'aria-describedby': describedBy, onInput,
      })
      output = h('output', { for: id, class: 'field-output' })
      labelNode = h('label', { for: id, class: 'field-label' }, field.label)
    } else if (field.type === 'checkbox') {
      control = h('input', { id, type: 'checkbox', checked: Boolean(field.default), 'aria-describedby': describedBy, onChange: onInput })
      labelNode = h('label', { for: id, class: 'field-check-label' }, field.label)
    } else {
      control = h('input', {
        id, class: 'field-input', type: field.type === 'number' ? 'number' : 'text',
        inputmode: field.type === 'number' ? 'decimal' : null,
        min: field.min, max: field.max, step: field.step ?? (field.type === 'number' ? 'any' : null),
        value: field.default ?? '', placeholder: field.placeholder, maxlength: field.maxLength,
        'aria-describedby': describedBy, onInput,
      })
      if (field.type === 'number') control.addEventListener('blur', () => { touched.add(field.id); refresh() })
      labelNode = h('label', { for: id, class: 'field-label' }, field.label)
    }

    const error = h('p', { id: errorId, class: 'field-error', hidden: true })
    const help = field.help
      ? h('p', { id: helpId, class: 'field-help' }, typeof field.help === 'function' ? '' : field.help)
      : null
    const wrapper =
      field.type === 'checkbox'
        ? h('div', { class: 'field field-check', dataset: { field: field.id } }, control, labelNode, help, error)
        : h(
            'div',
            { class: 'field', dataset: { field: field.id } },
            h('div', { class: 'field-head' }, labelNode, output),
            control,
            field.unit ? h('span', { class: 'field-unit' }, field.unit) : null,
            help,
            error,
          )
    rows.set(field.id, { wrapper, control, error, output, help })
    return wrapper
  }

  const fieldset = h(
    'fieldset',
    { class: 'settings-fields' },
    h('legend', { class: 'sr-only' }, title),
    fields.map(build),
  )
  const element = h(
    'div',
    { class: 'settings-panel' },
    h('h2', { class: 'panel-title' }, title),
    fields.length > 0 ? fieldset : h('p', { class: 'panel-empty' }, 'This tool has no settings.'),
  )
  refresh()

  return {
    element,
    getValues: values,
    setValues(patch) {
      for (const [id, value] of Object.entries(patch)) {
        const row = rows.get(id)
        if (!row) continue
        const field = fields.find((f) => f.id === id)
        if (field.type === 'checkbox') row.control.checked = Boolean(value)
        else if (field.type === 'radio') {
          for (const input of row.control.querySelectorAll('input')) input.checked = input.value === String(value)
        } else row.control.value = value === null || value === undefined ? '' : String(value)
      }
      refresh()
    },
    isValid: () => refresh().length === 0,
    validate: () => refresh({ showAll: true }),
    setDisabled: (value) => { fieldset.disabled = value },
    // Replaces a select's choices (for example sizes that depend on the file). Keeps the current value
    // when it is still offered, otherwise falls back to the first choice. Does not call onChange.
    setOptions(id, options) {
      const row = rows.get(id)
      const field = fields.find((f) => f.id === id)
      if (!row || field?.type !== 'select' || options.length === 0) return
      const current = row.control.value
      field.options = options
      row.control.replaceChildren(...options.map((o) => h('option', { value: o.value }, o.label)))
      row.control.value = options.some((o) => String(o.value) === current) ? current : String(options[0].value)
      refresh()
    },
  }
}
