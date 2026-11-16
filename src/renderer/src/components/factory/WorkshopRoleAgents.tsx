import { translate } from '@/i18n/i18n'
import { useEffect, useState } from 'react'
import { Network, MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import { stageWorkshopSkillTask } from './workshop-skill-task'
import { isNativeChatSendSupportedAgent } from '../../../../shared/native-chat-agent-support'
import { Button } from '@/components/ui/button'
import { translateFactory as copy } from '@/i18n/factory-copy'
import { useAppStore } from '@/store'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { AGENT_SESSION_SYSTEM_LABELS } from '../sessions/agent-session-systems'
import { openManagedAgent } from '../sessions/managed-agent-open'
import { useManagedAgentDirectoryRegistry } from '../sessions/use-managed-agent-directory-registry'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

/** Workshop roles are the existing Studio Agent identities and profiles. */
export function WorkshopRoleAgents({
  onSelectedAgentChange
}: {
  onSelectedAgentChange?: (agent: ManagedAgentInstance | null) => void
}): React.JSX.Element {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const workspaceId =
    useAppStore((state) => state.activeWorktreeId) ?? FLOATING_TERMINAL_WORKTREE_ID
  const registry = useManagedAgentDirectoryRegistry()
  const agents = registry.managedInstances.filter(
    (agent) =>
      agent.workspaceId === workspaceId || agent.workspaceId === FLOATING_TERMINAL_WORKTREE_ID
  )
  const selected = agents.find((agent) => agent.id === selectedId)
  const unavailable = registry.registryLoading || !!registry.registryError || opening
  useEffect(() => {
    onSelectedAgentChange?.(selected ?? null)
    return () => onSelectedAgentChange?.(null)
  }, [selected, onSelectedAgentChange])

  async function openAgent(agent: ManagedAgentInstance): Promise<void> {
    setOpening(true)
    try {
      await openManagedAgent(agent)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy('agentOpenError'))
    } finally {
      setOpening(false)
    }
  }

  async function prepareModelTest(): Promise<void> {
    if (!selected) {
      return
    }
    setOpening(true)
    try {
      await stageWorkshopSkillTask(selected, copy('modelTestPrompt'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy('agentOpenError'))
    } finally {
      setOpening(false)
    }
  }

  return (
    <div className="shrink-0 border-b border-border px-5 py-3" data-workshop-role-agents>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 items-center gap-2 text-sm">
          <span className="shrink-0 text-muted-foreground">{copy('roleAgent')}</span>
          <select
            className="h-9 min-w-0 max-w-72 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            data-workshop-agent-selection
            aria-label={copy('roleAgent')}
            value={selected?.id ?? ''}
            disabled={unavailable}
            onChange={(event) => setSelectedId(event.target.value || null)}
          >
            <option value="">{copy('selectRoleAgent')}</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {AGENT_SESSION_SYSTEM_LABELS[agent.system]} · {agent.displayName}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="sm"
          variant="outline"
          data-workshop-manage-organization
          disabled={unavailable}
          onClick={() => {
            const state = useAppStore.getState()
            state.setAgentDirectoryView('graph')
            state.openProjectExtension('agent-directory')
          }}
        >
          <Network className="size-4" />
          {translate('agentStudio.easel.manageOrganization', '管理组织')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            const state = useAppStore.getState()
            state.openSettingsTarget({ pane: 'accounts', repoId: null })
            state.openSettingsPage()
          }}
        >
          {copy('runtimeAccounts')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            const state = useAppStore.getState()
            state.openSettingsTarget({ pane: 'agents', repoId: null })
            state.openSettingsPage()
          }}
        >
          {copy('runtimeAgents')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          data-workshop-open-agent
          disabled={unavailable || !selected}
          onClick={() => selected && void openAgent(selected)}
        >
          <MessageSquare className="size-4" />
          {copy('openRoleChat')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={unavailable || !selected || !isNativeChatSendSupportedAgent(selected.system)}
          onClick={() => void prepareModelTest()}
        >
          {copy('modelTest')}
        </Button>
      </div>
      {registry.registryError ? (
        <div className="mt-2 flex items-center gap-2 text-sm" role="alert">
          <span>{registry.registryError}</span>
          <Button size="sm" variant="ghost" onClick={() => void registry.reloadRegistry()}>
            {copy('retry')}
          </Button>
        </div>
      ) : (
        <div className="mt-2 space-y-1 text-xs text-muted-foreground">
          <p>{copy('roleAgentDescription')}</p>
          <p>{copy('runtimeSettingsDescription')}</p>
        </div>
      )}
    </div>
  )
}
