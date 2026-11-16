import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { translate } from '@/i18n/i18n'
import { StudioMcpRegisterSchema, type StudioMcpInventory } from '../../../../shared/studio-mcp'

export function StudioMcpRegistration({ inventory, onSaved }: {
  inventory: StudioMcpInventory
  onSaved: (value: StudioMcpInventory) => void
}): React.JSX.Element {
  const [sourceId, setSourceId] = useState('')
  const [name, setName] = useState('')
  const [configuration, setConfiguration] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const source = inventory.sources.find((item) => item.id === sourceId)
  async function register(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    setFailed(false)
    try {
      const value = StudioMcpRegisterSchema.parse({ sourceId, expectedRevision: source?.revision, name, server: JSON.parse(configuration) })
      setBusy(true)
      onSaved(await window.api.studioTools.registerMcpServer(value))
      setConfiguration('')
      setName('')
    } catch {
      setFailed(true)
    } finally { setBusy(false) }
  }
  return <form onSubmit={(event) => void register(event)} className="space-y-3 rounded-lg border p-4">
    <h2 className="text-sm font-medium">{translate('agentStudio.dataPages.tools.register', 'Register a native MCP server')}</h2>
    <p className="text-xs text-muted-foreground">{translate('agentStudio.dataPages.tools.registerHint', 'Check the capability ownership table first. Native search, web and Obsidian tools do not need duplicate installation. Registration changes the selected native user configuration.')}</p>
    <label className="block text-sm">{translate('agentStudio.dataPages.tools.source', 'Native source')}
      <select className="mt-1 w-full rounded-md border bg-background p-2" value={sourceId} onChange={(e) => setSourceId(e.target.value)} disabled={busy}>
        <option value="">{translate('agentStudio.dataPages.tools.chooseSource', 'Choose a writable source')}</option>
        {inventory.sources.map((item) => <option key={item.id} value={item.id} disabled={!item.canRegister || item.status !== 'available'}>{item.label}</option>)}
      </select>
    </label>
    <label className="block text-sm">{translate('agentStudio.dataPages.tools.name', 'Server name')}<Input value={name} onChange={(e) => setName(e.target.value)} disabled={busy} /></label>
    <label className="block text-sm">{translate('agentStudio.dataPages.tools.configuration', 'Server configuration (JSON)')}<Textarea value={configuration} onChange={(e) => setConfiguration(e.target.value)} disabled={busy} autoComplete="off" spellCheck={false} /></label>
    {failed ? <p role="alert" className="text-sm text-destructive">{translate('agentStudio.dataPages.tools.writeFailed', 'Change rejected or source changed. Refresh and verify the configuration before retrying.')}</p> : null}
    <Button type="submit" disabled={busy || !source?.canRegister || source.status !== 'available' || !name.trim() || !configuration.trim()}>{translate('agentStudio.dataPages.tools.register', 'Register a native MCP server')}</Button>
  </form>
}
