import { h } from '../utils/dom.js'
import { THEME_MODES, getThemeMode, onThemeChange, setThemeMode } from '../utils/theme.js'
import { icon } from './icons.js'
import { showToast } from './toast.js'

const OPTIONS = {
  light: { label: 'Light', icon: 'Sun' },
  dark: { label: 'Dark', icon: 'Moon' },
  system: { label: 'System', icon: 'Monitor' },
}

// Three-way theme control: Light, Dark, System. The pressed button is the saved choice, and the
// control follows changes made elsewhere (another tab). Buttons have text labels for assistive
// technology; the visible face is the icon, with the name as a tooltip.
export function createThemeToggle() {
  const buttons = THEME_MODES.map((mode) =>
    h(
      'button',
      {
        type: 'button',
        class: 'theme-option',
        'aria-label': `${OPTIONS[mode].label} theme`,
        'aria-pressed': 'false',
        title: OPTIONS[mode].label,
        dataset: { themeMode: mode, testid: `theme-option-${mode}` },
        onClick: () => {
          if (!setThemeMode(mode)) showToast('Your theme choice could not be saved in this browser.')
        },
      },
      icon(OPTIONS[mode].icon, 16),
      // Shown only where there is room (the mobile menu); the icon-only face is used in the desktop header.
      h('span', { class: 'theme-option-label' }, OPTIONS[mode].label),
    ),
  )

  function sync() {
    const current = getThemeMode()
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.themeMode === current))
  }

  sync()
  onThemeChange(sync)

  return h('div', { class: 'theme-toggle', role: 'group', 'aria-label': 'Theme', dataset: { testid: 'theme-toggle' } }, buttons)
}
