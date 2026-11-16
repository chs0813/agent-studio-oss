import { ipcMain } from 'electron'
import { readExternalAgentReadiness } from '../studio-external-agents/external-agent-readiness'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { NativeMcpSources } from '../studio-tools/native-mcp-sources'
import {
  saveStudioMcpDistribution,
  type StudioMcpStore
} from '../studio-tools/studio-mcp-distribution'

export function registerStudioToolsHandlers(
  store: StudioMcpStore = {},
  sources = new NativeMcpSources()
): void {
  ipcMain.handle('studioTools:externalAgentStatus', (event) => {
    requireTrustedBrowserRenderer(event)
    return readExternalAgentReadiness()
  })
  ipcMain.handle('studioTools:mcpInventory', (event) => {
    requireTrustedBrowserRenderer(event)
    return sources.inventory()
  })
  ipcMain.handle('studioTools:registerMcpServer', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return sources.register(input)
  })
  ipcMain.handle('studioTools:saveMcpDistribution', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return saveStudioMcpDistribution(store, sources, input)
  })
}
