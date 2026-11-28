import { createToolPage } from '../components/tool-page.js'
import { getTool } from '../tools/registry.js'
import { toolModules } from '../tools/modules.js'
import { findToolLoader } from '../tools/loader.js'
import { recordRecent } from '../utils/storage.js'

export function renderToolPage(page) {
  const tool = getTool(page.toolId)
  const loader = findToolLoader(tool, toolModules)

  return createToolPage(tool, async () => {
    if (!loader) throw new Error(`No module for tool ${tool.id}`)
    const module = await loader()
    // `recordUse` is called by a tool after a successful run, so "recent tools" only lists tools that worked.
    return module.default({ tool, recordUse: () => recordRecent(tool.id) })
  })
}
