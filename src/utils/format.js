// Number and text formatting shared by the tool components.

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** 1536 -> "1.5 KB". Uses 1024-based units, the way operating systems show file sizes. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1)
  const value = bytes / 1024 ** exponent
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${UNITS[exponent]}`
}

/** "72% smaller", "12% larger" or "about the same size", comparing two byte counts. */
export function describeSizeChange(before, after) {
  if (!(before > 0) || !Number.isFinite(after)) return ''
  const percent = Math.round(((after - before) / before) * 100)
  if (percent === 0) return 'about the same size'
  return percent < 0 ? `${-percent}% smaller` : `${percent}% larger`
}

/** pluralise(1, 'file') -> "1 file", pluralise(3, 'file') -> "3 files". */
export const pluralise = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`

/** "1.2 MB → 640 KB · 47% smaller" for a file before and after processing. */
export function sizeSummary(before, after) {
  const change = describeSizeChange(before, after)
  return `${formatBytes(before)} → ${formatBytes(after)}${change ? ` · ${change}` : ''}`
}
