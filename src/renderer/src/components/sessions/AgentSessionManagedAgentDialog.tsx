import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { CreateManagedAgentDialog } from './CreateManagedAgentDialog'
import { ensureManagedAgentCreatedSession } from './managed-agent-open'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'
import {
  upsertManagedAgentInstance,
  createManagedAgentWithProfile,
  type ManagedAgentInstance
} from './managed-agent-registry'
import type { RuntimeSystem } from './types'
import { useAppStore } from '@/store'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { managedAgentWorkspaceOptions } from './managed-agent-workspace-catalog'

export function AgentSessionManagedAgentDialog({
  open,
  defaultSystem,
  workspaceId,
  workspacePath,
  canCreateIndependentWorktree,
  onCreateIndependentWorktree,
  onOpenChange,
  onOpenAgent,
  onInstancesChanged,
  onCreated,
  presetPostId,
  onManageRoles
}: {
  open: boolean
  defaultSystem: RuntimeSystem
  workspaceId: string
  workspacePath: string | null
  canCreateIndependentWorktree: boolean
  onCreateIndependentWorktree?: (args: {
    workspaceId: string
    system: RuntimeSystem
    displayName: string
  }) => Promise<{ workspaceId: string; workspacePath: string | null }>
  onOpenChange: (open: boolean) => void
  onOpenAgent: (instance: ManagedAgentInstance) => Promise<void>
  onInstancesChanged: (instances: ManagedAgentInstance[]) => void
  onCreated?: (instance: ManagedAgentInstance) => void
  presetPostId?: string | null
  onManageRoles?: () => void
}): React.JSX.Element {
  const worktreesByRepo = useAppStore((state) => (open ? state.worktreesByRepo : null))
  const folderWorkspaces = useAppStore((state) => (open ? state.folderWorkspaces : null))
  const repos = useAppStore((state) => (open ? state.repos : null))
  const projectGroups = useAppStore((state) => (open ? state.projectGroups : null))
  const workspaces = open
    ? managedAgentWorkspaceOptions({
        ...useAppStore.getState(),
        worktreesByRepo: worktreesByRepo ?? {},
        folderWorkspaces: folderWorkspaces ?? [],
        repos: repos ?? [],
        projectGroups: projectGroups ?? []
      })
    : []
  workspaces.push({
    id: FLOATING_TERMINAL_WORKTREE_ID,
    displayName: translate(
      'agentStudio.createAgent.floatingDefaultWorkspace',
      'Default local workspace'
    ),
    path: useAppStore.getState().settings?.workspaceDir ?? null,
    repoId: null
  })
  return (
    <CreateManagedAgentDialog
      open={open}
      defaultSystem={defaultSystem}
      workspaceId={workspaceId}
      workspacePath={workspacePath}
      workspaces={workspaces}
      canCreateIndependentWorktree={canCreateIndependentWorktree}
      onCreateIndependentWorktree={onCreateIndependentWorktree}
      onOpenChange={onOpenChange}
      presetPostId={presetPostId}
      onManageRoles={onManageRoles}
      onCreated={async (instance, openImmediately, profile) => {
        const instances = profile
          ? await createManagedAgentWithProfile({ instance, ...profile })
          : await upsertManagedAgentInstance(instance)
        onInstancesChanged(instances)
        const saved = instances.find((row) => row.id === instance.id) ?? instance
        onCreated?.(saved)
        if (openImmediately) {
          await onOpenAgent(saved)
        } else {
          // Why: a Room delivers only to an Agent with a provider session; create it now so a
          // department hire can receive Room messages before anyone opens its chat.
          void ensureManagedAgentCreatedSession(saved, saved.workspaceId).catch(() => undefined)
          toast.success(
            `${translate('agentStudio.managedAgent.created', 'Created')}${AGENT_SESSION_SYSTEM_LABELS[instance.system]}${translate('agentStudio.managedAgent.instance', 'Agent instance')}`
          )
        }
      }}
    />
  )
}
