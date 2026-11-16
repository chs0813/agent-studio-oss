import { useMemo, useState } from 'react'
import type { GlobalSettings } from '../../../../shared/global-settings-types'
import { parseExecutionHostId, toSshExecutionHostId } from '../../../../shared/execution-host'
import { StudioWorkspaceRootsSchema } from '../../../../shared/studio-workspace-roots'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { SettingsSubsectionHeader } from './SettingsFormControls'

export function StudioWorkspaceSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (value: Partial<GlobalSettings>) => void
}) {
  const repos = useAppStore((state) => state.repos)
  const folders = useAppStore((state) => state.folderWorkspaces)
  const [host, setHost] = useState('local')
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const localLabel = translate('agentStudio.workspaces.local', 'This computer')
  const hosts = useMemo(() => {
    const result = new Map([['local', localLabel]])
    for (const row of [
      ...repos.map((repo) => ({
        name: repo.displayName,
        executionHostId: repo.executionHostId,
        connectionId: repo.connectionId
      })),
      ...folders
    ]) {
      const parsed =
        parseExecutionHostId(row.executionHostId) ??
        parseExecutionHostId(row.connectionId ? toSshExecutionHostId(row.connectionId) : 'local')
      if (parsed?.kind === 'ssh' && !result.has(parsed.id)) {
        result.set(parsed.id, `${row.name} · SSH`)
      }
    }
    for (const key of Object.keys(settings.studioWorkspaceRoots ?? {})) {
      const parsed = parseExecutionHostId(key)
      if (parsed?.kind === 'ssh' && !result.has(parsed.id)) {
        result.set(parsed.id, `SSH · ${parsed.targetId}`)
      }
    }
    return [...result]
  }, [repos, folders, settings.studioWorkspaceRoots, localLabel])
  const value = draft ?? settings.studioWorkspaceRoots?.[host] ?? ''
  const save = () => {
    const parsed = StudioWorkspaceRootsSchema.safeParse({
      ...settings.studioWorkspaceRoots,
      [host]: value
    })
    setError(!parsed.success)
    if (parsed.success) {
      updateSettings({ studioWorkspaceRoots: parsed.data })
      setDraft(null)
    }
  }
  const reset = () => {
    const next = { ...settings.studioWorkspaceRoots }
    delete next[host]
    updateSettings({ studioWorkspaceRoots: next })
    setDraft(null)
    setError(false)
  }
  return (
    <section className="space-y-3" data-studio-workspace-settings>
      <SettingsSubsectionHeader
        title={translate('agentStudio.workspaces.title', 'Workspace directories')}
        description={translate(
          'agentStudio.workspaces.description',
          'Changes apply to new directories. Registered paths stay unchanged.'
        )}
      />
      <div className="grid gap-2">
        <Label htmlFor="studio-workspace-host">
          {translate('agentStudio.workspaces.host', 'Execution host')}
        </Label>
        <Select
          value={host}
          onValueChange={(value) => {
            setHost(value)
            setDraft(null)
            setError(false)
          }}
        >
          <SelectTrigger id="studio-workspace-host">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {hosts.map(([id, label]) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Label htmlFor="studio-workspace-root">
          {translate('agentStudio.workspaces.root', 'Directory root')}
        </Label>
        <Input
          id="studio-workspace-root"
          value={value}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={
            host === 'local'
              ? translate(
                  'agentStudio.workspaces.documentsDefault',
                  'System Documents / Agent Studio'
                )
              : translate(
                  'agentStudio.workspaces.remoteRequired',
                  'Choose an absolute directory on this remote host'
                )
          }
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {translate(
              'agentStudio.workspaces.invalidRoot',
              'Enter an absolute path for the selected host.'
            )}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={save} disabled={!value.trim()}>
            {translate('agentStudio.workspaces.save', 'Save root')}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={reset}>
            {translate('agentStudio.workspaces.reset', 'Reset root')}
          </Button>
        </div>
      </div>
    </section>
  )
}
