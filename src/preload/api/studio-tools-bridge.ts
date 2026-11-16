import { ipcRenderer } from 'electron'
import type { ExternalAgentReadiness } from '../../shared/studio-tools'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { StudioMcpInventory, StudioMcpRef, StudioMcpServer } from '../../shared/studio-mcp'

export type StudioToolsApi = {
  externalAgentStatus: () => Promise<ExternalAgentReadiness>
  mcpInventory: () => Promise<StudioMcpInventory>
  registerMcpServer: (input: {
    sourceId: string
    expectedRevision: string
    name: string
    server: StudioMcpServer
  }) => Promise<StudioMcpInventory>
  saveMcpDistribution: (input: {
    agentId: string
    expectedRevision: number
    refs: StudioMcpRef[]
  }) => Promise<ManagedAgentDirectorySnapshot>
}

export const studioToolsApi: StudioToolsApi = {
  externalAgentStatus: () => ipcRenderer.invoke('studioTools:externalAgentStatus'),
  mcpInventory: () => ipcRenderer.invoke('studioTools:mcpInventory'),
  registerMcpServer: (input) => ipcRenderer.invoke('studioTools:registerMcpServer', input),
  saveMcpDistribution: (input) => ipcRenderer.invoke('studioTools:saveMcpDistribution', input)
}
