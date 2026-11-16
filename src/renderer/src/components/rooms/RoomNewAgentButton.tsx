import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { AgentSessionManagedAgentDialog } from '../sessions/AgentSessionManagedAgentDialog'
import { ensureManagedAgentCreatedSession } from '../sessions/managed-agent-open'
import { createIndependentManagedAgentWorktree } from '../sessions/managed-agent-worktree'

/**
 * Creates an Agent without leaving the Room flow. A Room can only wake a member that has its own
 * session, so the new Agent's session is created in the background before it is handed back.
 */
export function RoomNewAgentButton({
  disabled,
  presetPostId,
  onReady
}: {
  disabled: boolean
  /** Creating inside a department Room seats the Agent in that department's post. */
  presetPostId?: string | null
  onReady: (instance: ManagedAgentInstance) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [preparing, setPreparing] = useState(false)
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
        disabled={disabled || preparing}
        data-room-new-agent
        onClick={() => setOpen(true)}
      >
        <Plus className="size-4" />
        {preparing
          ? translate('agentStudio.roomV2.preparingAgent', '正在准备新 Agent…')
          : translate('agentStudio.roomV2.newAgent', '新建 Agent')}
      </Button>
      {open ? (
        <AgentSessionManagedAgentDialog
          open={open}
          defaultSystem="claude"
          workspaceId={workspaceId}
          workspacePath={worktree?.path ?? null}
          canCreateIndependentWorktree={Boolean(worktree?.repoId)}
          onCreateIndependentWorktree={(args) => createIndependentManagedAgentWorktree(args)}
          onOpenChange={setOpen}
          // Why: opening a tab would leave the Room; the session is created below instead.
          onOpenAgent={async () => undefined}
          onInstancesChanged={() => undefined}
          presetPostId={presetPostId}
          onCreated={(instance) => {
            setPreparing(true)
            void ensureManagedAgentCreatedSession(instance, instance.workspaceId)
              .then(({ instance: bound }) => onReady(bound))
              .finally(() => setPreparing(false))
          }}
        />
      ) : null}
    </>
  )
}
