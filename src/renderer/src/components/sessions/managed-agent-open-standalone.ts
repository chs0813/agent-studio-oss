import { useAppStore } from '@/store'
import type { AgentChatDestination } from '../../../../shared/ui-chrome-types'
import { openAgentChatSession } from './agent-chat-session'
import { registeredManagedAgentWorkspaces } from './managed-agent-open-worktree'
import { resolveManagedNativeChatStartupCwd } from './managed-agent-native-chat-tab'
import { updateManagedAgentInstance, type ManagedAgentInstance } from './managed-agent-registry'
import { enableNativeChatIfNeeded } from './managed-agent-launch'

/** Opens a bound local Agent on the sessions page without creating a terminal tab. */
export async function openManagedAgentStandalone(
  instance: ManagedAgentInstance & {
    providerSession: NonNullable<ManagedAgentInstance['providerSession']>
  },
  worktreeId: string,
  destination?: AgentChatDestination
): Promise<void> {
  const store = useAppStore.getState()
  await enableNativeChatIfNeeded(instance, store)
  const worktreePath = registeredManagedAgentWorkspaces({
    worktrees: store.allWorktrees(),
    folderWorkspaces: store.folderWorkspaces
  }).find((entry) => entry.id === worktreeId)?.path
  const opened = await openAgentChatSession({
    ...(destination ? { destination } : {}),
    roomSession: 'private',
    agent: instance.system,
    worktreeId,
    providerSession: instance.providerSession,
    managedAgentId: instance.id,
    cwd: resolveManagedNativeChatStartupCwd({
      workspacePath: instance.workspacePath,
      worktreePath,
      defaultWorkspacePath: store.settings?.workspaceDir
    }),
    title: instance.displayName
  })
  if (opened) {
    await updateManagedAgentInstance(instance.id, { lastOpenedAt: new Date().toISOString() })
  }
}
