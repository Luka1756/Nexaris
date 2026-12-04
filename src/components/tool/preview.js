import { h } from '../../utils/dom.js'
import { formatBytes } from '../../utils/format.js'
import { icon } from '../icons.js'

const TEXT_PREVIEW_CHARS = 2000

/**
 * A preview for one output ({ name, blob }), chosen by its MIME type:
 *   image/*          the image            audio/*   an audio player      video/*  a video player
 *   text/*, JSON     the first characters application/pdf  a document card with an "Open" link
 *   anything else    a generic file card
 * The PDF is shown as a card, not rendered inline, because inline PDF rendering is not available in
 * every browser. `urls` is a store from createObjectUrlStore(); the caller releases it.
 */
export function createOutputPreview(output, urls) {
  const { name, blob } = output
  const type = blob.type || ''

  if (type.startsWith('image/')) {
    return h('img', { class: 'preview-image', src: urls.create(blob), alt: `Preview of ${name}`, decoding: 'async' })
  }
  // The #t=0.1 media fragment asks the browser to show a frame before play, instead of a black box.
  if (type.startsWith('video/')) {
    return h('video', { class: 'preview-video', controls: true, preload: 'metadata', playsinline: true, src: `${urls.create(blob)}#t=0.1`, 'aria-label': `Video preview of ${name}` })
  }
  if (type.startsWith('audio/')) {
    return h('audio', { class: 'preview-audio', controls: true, preload: 'metadata', src: urls.create(blob), 'aria-label': `Audio preview of ${name}` })
  }
  if (type.startsWith('text/') || type === 'application/json') {
    const pre = h('pre', { class: 'preview-text', tabindex: '0', 'aria-label': `Text preview of ${name}` }, 'Loading preview…')
    blob.slice(0, TEXT_PREVIEW_CHARS * 4).text().then((text) => {
      const clipped = text.length > TEXT_PREVIEW_CHARS || blob.size > TEXT_PREVIEW_CHARS * 4
      pre.textContent = text.slice(0, TEXT_PREVIEW_CHARS) + (clipped ? '\n…' : '')
    })
    return pre
  }
  if (type === 'application/pdf') {
    return h(
      'div',
      { class: 'preview-card' },
      icon('FileText', 36),
      h('span', {}, 'PDF document', h('br'), formatBytes(blob.size)),
      h('a', { class: 'preview-open', href: urls.create(blob), target: '_blank', rel: 'noopener' }, 'Open in a new tab', h('span', { class: 'sr-only' }, ` (${name})`)),
    )
  }
  return h('div', { class: 'preview-card' }, icon('File', 36), h('span', {}, type || 'File', h('br'), formatBytes(blob.size)))
}

/**
 * Before/after comparison for two images. A native range input drives the divider, so it works with
 * mouse, touch and keyboard (arrow keys, Home, End) and is announced by screen readers.
 */
export function createComparison({ before, after, urls }) {
  const beforeImg = h('img', { class: 'compare-img', src: urls.create(before.blob), alt: before.alt ?? 'Before' })
  const afterImg = h('img', { class: 'compare-img compare-after', src: urls.create(after.blob), alt: after.alt ?? 'After' })
  const stage = h('div', { class: 'compare-stage' }, beforeImg, afterImg)
  const slider = h('input', {
    type: 'range', class: 'compare-slider', min: '0', max: '100', step: '1', value: '50',
    'aria-label': 'Comparison divider: drag left to see more of the after image, right to see more of the before image',
  })
  const handle = h('div', { class: 'compare-handle', 'aria-hidden': 'true' })
  stage.append(handle)

  const update = () => {
    const position = Number(slider.value)
    stage.style.setProperty('--compare-position', `${position}%`)
    slider.setAttribute('aria-valuetext', `${position}% before, ${100 - position}% after`)
  }
  slider.addEventListener('input', update)
  update()

  const setAspectRatio = (img) => {
    if (img.naturalWidth && img.naturalHeight) {
      stage.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`
    }
  }
  beforeImg.addEventListener('load', () => setAspectRatio(beforeImg))

  const captions = h(
    'figcaption',
    { class: 'compare-captions' },
    h('span', {}, `Before: ${before.label}`),
    h('span', {}, `After: ${after.label}`),
  )

  // A browser cannot always display the original (HEIC, TIFF, or a format it can convert but not show) or,
  // in principle, the result. A slider over a broken image is useless, so show the side that works on its
  // own, without the divider, and say which side is missing.
  let unavailable = false
  const showOnly = (shown, missingLabel) => {
    if (unavailable) return
    unavailable = true
    stage.classList.add('compare-single')
    shown.classList.remove('compare-after')
    for (const img of [beforeImg, afterImg]) if (img !== shown) img.remove()
    handle.remove()
    slider.hidden = true
    setAspectRatio(shown)
    shown.addEventListener('load', () => setAspectRatio(shown))
    captions.append(h('span', { class: 'compare-note', role: 'note' }, `This browser can't display the ${missingLabel} image, so only the ${shown === afterImg ? 'result' : 'original'} is shown.`))
  }
  beforeImg.addEventListener('error', () => showOnly(afterImg, 'original'))
  afterImg.addEventListener('error', () => showOnly(beforeImg, 'result'))

  return h('figure', { class: 'compare' }, stage, slider, captions)
}
