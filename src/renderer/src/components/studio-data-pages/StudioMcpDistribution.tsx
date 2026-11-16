import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { translate } from '@/i18n/i18n'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { StudioMcpInventory } from '../../../../shared/studio-mcp'

export function StudioMcpDistribution({ inventory, directory, agents, onSaved }: {
  inventory: StudioMcpInventory
  directory: ManagedAgentDirectorySnapshot
  agents: ManagedAgentInstance[]
  onSaved: (value: ManagedAgentDirectorySnapshot) => void
}): React.JSX.Element {
  const [agentId, setAgentId] = useState('')
  const profile = directory.profiles.find((item) => item.agentId === agentId)
  const [refs, setRefs] = useState(profile?.mcpServerRefs ?? [])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState(false)
  async function save(): Promise<void> {
    setBusy(true); setFailed(false); setSaved(false)
    try { onSaved(await window.api.studioTools.saveMcpDistribution({ agentId, expectedRevision: profile?.revision ?? 0, refs })); setSaved(true) }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return <section className="space-y-3 rounded-lg border p-4">
    <h2 className="text-sm font-medium">{translate('agentStudio.dataPages.tools.distribution', 'Additional tools per Agent')}</h2>
    <p className="text-xs text-muted-foreground">{translate('agentStudio.dataPages.tools.distributionHint', 'Native user and repository tools are inherited. These references add tools at the next supported safe session turn. Unselecting does not uninstall inherited tools or change permissions.')}</p>
    <label className="block text-sm">{translate('agentStudio.dataPages.tools.agent', 'Agent')}
      <select className="mt-1 w-full rounded-md border bg-background p-2" value={agentId} disabled={busy} onChange={(event) => {
        const id = event.target.value; setAgentId(id); setRefs(directory.profiles.find((item) => item.agentId === id)?.mcpServerRefs ?? []); setSaved(false); setFailed(false)
      }}>
        <option value="">{translate('agentStudio.dataPages.tools.chooseAgent', 'Choose an Agent')}</option>
        {agents.map((item) => <option key={item.id} value={item.id} disabled={item.disabled}>{item.displayName}</option>)}
      </select>
    </label>
    <div className="space-y-2">
      {inventory.servers.map((server) => {
        const selected = refs.some((ref) => ref.sourceId === server.ref.sourceId && ref.name === server.ref.name)
        return <label className="flex items-center gap-2 text-sm" key={`${server.ref.sourceId}:${server.ref.name}`}>
          <Checkbox checked={selected} disabled={busy || !agentId || (!server.available && !selected)} onCheckedChange={(checked) => {
            setSaved(false)
            setRefs((current) => checked === true ? [...current, server.ref] : current.filter((ref) => ref.sourceId !== server.ref.sourceId || ref.name !== server.ref.name))
          }} />
          <span>{server.ref.name}</span><span className="text-xs text-muted-foreground">{inventory.sources.find((item) => item.id === server.ref.sourceId)?.label}</span>
          {!server.available ? <span className="text-xs text-muted-foreground">{translate('agentStudio.dataPages.tools.unavailable', 'Unavailable')}</span> : null}
        </label>
      })}
      {refs.filter((ref) => !inventory.servers.some((server) => server.ref.sourceId === ref.sourceId && server.ref.name === ref.name)).map((ref) => <label className="flex items-center gap-2 text-sm" key={`${ref.sourceId}:${ref.name}`}><Checkbox checked disabled={busy} onCheckedChange={() => setRefs((current) => current.filter((item) => item !== ref))} />{ref.name} · {translate('agentStudio.dataPages.tools.unavailable', 'Unavailable')}</label>)}
    </div>
    {failed ? <p role="alert" className="text-sm text-destructive">{translate('agentStudio.dataPages.tools.writeFailed', 'Change rejected or source changed. Refresh and verify the configuration before retrying.')}</p> : null}
    {saved ? <p role="status" className="text-sm text-muted-foreground">{translate('agentStudio.dataPages.tools.saved', 'References saved. The native session owner determines when they can take effect.')}</p> : null}
    <Button disabled={busy || !agentId} onClick={() => void save()}>{translate('agentStudio.dataPages.tools.save', 'Save distribution')}</Button>
  </section>
}
