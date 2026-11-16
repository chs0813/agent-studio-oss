import type { CommandHandler } from '../dispatch'
import { getOptionalStringFlag } from '../flags'
import { findToolEntries, loadToolCenterCatalog } from '../tool-center/tool-center-catalog'
import { refreshToolCache } from '../tool-center/tool-center-runtime'
import { serveToolCenter } from '../tool-center/tool-center-server'

export const TOOL_CENTER_HANDLERS: Record<string, CommandHandler> = {
  'tools serve': async ({ flags }) => {
    const caller =
      getOptionalStringFlag(flags, 'caller') ?? process.env.STUDIO_TOOLS_CALLER ?? 'unknown'
    await serveToolCenter({ caller })
  },
  'tools refresh': async ({ flags, json }) => {
    const catalog = loadToolCenterCatalog()
    const only = (getOptionalStringFlag(flags, 'server') ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
    await refreshToolCache(catalog, { force: true, ...(only.length > 0 ? { only } : {}) })
    const servers = Object.entries(catalog.cache.servers).map(([name, entry]) => ({
      name,
      tools: entry.tools.length,
      ...(entry.error ? { error: entry.error } : {})
    }))
    if (json) {
      console.log(JSON.stringify({ servers }, null, 2))
      return
    }
    for (const server of servers) {
      console.log(
        `${server.name}\t${server.tools} tools${server.error ? `\terror: ${server.error}` : ''}`
      )
    }
  },
  'tools find': async ({ flags, json }) => {
    const catalog = loadToolCenterCatalog()
    const found = findToolEntries(catalog.entries, getOptionalStringFlag(flags, 'query') ?? '', 30)
    if (json) {
      console.log(JSON.stringify({ total: catalog.entries.length, found }, null, 2))
      return
    }
    for (const entry of found) {
      console.log(`${entry.id}${entry.callable ? ' [callable]' : ''}\t${entry.description}`)
    }
  }
}
