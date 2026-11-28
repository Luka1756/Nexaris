// Lazy loaders for every tool module, keyed like './edit/image-compressor.js'.
// Vite turns each file into its own chunk, so a tool's code is downloaded only on its page.
export const toolModules = import.meta.glob('./*/*.js')
