// Loads the video engine (Mediabunny, which drives the browser's WebCodecs) on first use.
// It is a dynamic import, so Vite puts it in its own chunk and the rest of Nexaris never downloads it.

let loading = null

export function loadEngine() {
  loading ??= import('mediabunny').catch((error) => {
    loading = null // let a later attempt try again (a network failure, say)
    throw error
  })
  return loading
}
