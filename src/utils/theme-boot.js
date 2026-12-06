// The theme choice is stored under this key: 'light' or 'dark'. No key means System (the default).
export const THEME_KEY = 'nexaris:theme'

// Runs inline in <head> before first paint, so a saved Light or Dark choice never flashes the other
// theme. System needs nothing: the CSS follows prefers-color-scheme by itself when <html> has no
// data-theme. Plain ES5 in a string, because it is inlined into every page by build/pages-plugin.js,
// and it must stay in step with applyTheme() in theme.js (tests/theme.test.js runs both).
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t)}}catch(e){}`
