import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { AgentSessionManagedAgentDialog } from './AgentSessionManagedAgentDialog'
import { openManagedAgent } from './managed-agent-open'
import { useManagedAgentDirectory } from './managed-agent-directory-context'
import { createIndependentManagedAgentWorktree } from './managed-agent-worktree'
import type { ManagedAgentInstance } from './managed-agent-registry'
import type { RuntimeSystem } from './types'
import { isManagedAgentSystem } from '../../../../shared/managed-agent-types'

export function ManagedAgentDirectoryCreation({
  defaultSystem,
  disabled,
  onCreated,
  onInstancesChanged,
  presetPostId
}: {
  defaultSystem: RuntimeSystem
  disabled: boolean
  onCreated: (instance: ManagedAgentInstance) => void
  onInstancesChanged: (instances: ManagedAgentInstance[]) => void
  /** Opened from a post: the new Agent takes a seat there (the first seat leads). */
  presetPostId?: string | null
}) {
  const [open, setOpen] = useState(false)
  const directory = useManagedAgentDirectory()
  const activeWorktreeId = useAppStore((state) => state.activeWorktreeId)
  const workspaceId = activeWorktreeId ?? FLOATING_TERMINAL_WORKTREE_ID
  const worktree = useAppStore
    .getState()
    .allWorktrees()
    .find((entry) => entry.id === workspaceId)
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || !isManagedAgentSystem(defaultSystem)}
        title={
          !isManagedAgentSystem(defaultSystem)
            ? translate('agentStudio.native.creationPending', '该系统的岗位创建正在接入')
            : undefined
        }
        data-directory-create-agent
        data-create-managed-agent
        onClick={() => setOpen(true)}
      >
        <Plus className="size-4" />
        {translate('agentStudio.directory.create', 'New')}
      </Button>
      {open && (
        <AgentSessionManagedAgentDialog
          open={open}
          defaultSystem={defaultSystem}
          workspaceId={workspaceId}
          workspacePath={worktree?.path ?? null}
          canCreateIndependentWorktree={Boolean(worktree?.repoId)}
          onCreateIndependentWorktree={(args) => createIndependentManagedAgentWorktree(args)}
          onOpenChange={setOpen}
          onOpenAgent={openManagedAgent}
          onInstancesChanged={onInstancesChanged}
          onCreated={onCreated}
          presetPostId={presetPostId}
          onManageRoles={
            directory
              ? () => {
                  setOpen(false)
                  directory.setView('roles')
                }
              : undefined
          }
        />
      )}
    </>
  )
}
