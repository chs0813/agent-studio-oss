import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { StudioMcpInventory } from '../../../../shared/studio-mcp'
import { StudioMcpRegistration } from './StudioMcpRegistration'
import { StudioMcpDistribution } from './StudioMcpDistribution'

export function StudioMcpPanel(): React.JSX.Element {
  const [data, setData] = useState<{ inventory: StudioMcpInventory; directory: ManagedAgentDirectorySnapshot; agents: ManagedAgentInstance[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    let active = true
    setData(null); setFailed(false)
    void Promise.all([window.api.studioTools.mcpInventory(), window.api.managedAgents.getDirectory(), window.api.managedAgents.list()]).then(([inventory, directory, agents]) => {
      if (active) { setData({ inventory, directory, agents }) }
    }).catch(() => { if (active) { setFailed(true) } })
    return () => { active = false }
  }, [generation])
  return <div className="space-y-4">
    <Button variant="outline" onClick={() => setGeneration((value) => value + 1)}>{translate('agentStudio.dataPages.common.refresh', 'Refresh')}</Button>
    {failed ? <p role="alert" className="text-sm text-destructive">{translate('agentStudio.dataPages.tools.loadFailed', 'Native tool sources are unavailable. Refresh after the owner is connected.')}</p> : !data ? <p role="status">{translate('agentStudio.dataPages.common.loading', 'Loading…')}</p> : <>
      <div className="rounded-lg border p-4 text-sm">
        <h2 className="font-medium">{translate('agentStudio.dataPages.tools.sources', 'Native configuration sources')}</h2>
        {data.inventory.sources.map((source) => <p key={source.id} className="mt-2 text-muted-foreground">{source.label} · {source.status === 'available' ? translate('agentStudio.dataPages.tools.available', 'Available') : translate('agentStudio.dataPages.tools.unavailable', 'Unavailable')}</p>)}
        {data.inventory.servers.length === 0 ? <p className="mt-2 text-muted-foreground">{translate('agentStudio.dataPages.tools.empty', 'No native MCP servers registered.')}</p> : null}
      </div>
      <StudioMcpDistribution inventory={data.inventory} directory={data.directory} agents={data.agents} onSaved={(directory) => setData({ ...data, directory })} />
      <StudioMcpRegistration inventory={data.inventory} onSaved={(inventory) => setData({ ...data, inventory })} />
    </>}
  </div>
}
