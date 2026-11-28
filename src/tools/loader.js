// Finds the module that implements a tool. By convention a tool lives at
//   src/tools/<category>/<id>.js
// The module map comes from Vite's import.meta.glob (see src/pages/tool.js); passing it in keeps
// this lookup pure and testable.

export const toolModulePath = (tool) => `./${tool.category}/${tool.id}.js`

/** Returns the lazy loader for a tool's module, or null if the module does not exist. */
export const findToolLoader = (tool, modules) => modules[toolModulePath(tool)] ?? null
