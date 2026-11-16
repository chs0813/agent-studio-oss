import { isTuiAgent } from '../../../../shared/tui-agent-config'
import type { RuntimeSystem } from './types'
import { useAppStore } from '@/store'
import { managedAgentWorktreeName } from './managed-agent-registry'
import type { ManagedAgentWorkspaceMode } from './managed-agent-registry'
import type { ManagedAgentCreationProfile } from '../../../../shared/managed-agent-directory-types'

export async function createIndependentManagedAgentWorktree(args: {
  workspaceId: string
  system: RuntimeSystem
  displayName: string
}): Promise<{ workspaceId: string; workspacePath: string | null }> {
  const store = useAppStore.getState()
  const currentWorktree = store.allWorktrees?.().find((entry) => entry.id === args.workspaceId)
  if (!currentWorktree?.repoId) {
    throw new Error('请先打开一个已登记项目，再创建独立 worktree')
  }

  const result = await store.createWorktree(
    currentWorktree.repoId,
    managedAgentWorktreeName(args.displayName),
    undefined,
    'inherit',
    undefined,
    'unknown',
    args.displayName,
    undefined,
    undefined,
    undefined,
    isTuiAgent(args.system) ? args.system : undefined
  )
  return { workspaceId: result.worktree.id, workspacePath: result.worktree.path }
}

export async function resolveManagedAgentCreationTarget(args: {
  mode: ManagedAgentWorkspaceMode
  workspaceId: string
  workspacePath: string | null
  system: RuntimeSystem
  displayName: string
  workspacePreparation?: ManagedAgentCreationProfile['workspacePreparation']
  createIndependent?: (input: {
    workspaceId: string
    system: RuntimeSystem
    displayName: string
  }) => Promise<{ workspaceId: string; workspacePath: string | null }>
}): Promise<{ workspaceId: string; workspacePath: string | null }> {
  if (args.mode === 'worktree' && args.workspacePreparation?.kind !== 'permanent-worktree') {
    if (!args.createIndependent) {
      throw new Error('当前运行时不支持创建独立 worktree')
    }
    return args.createIndependent({
      workspaceId: args.workspaceId,
      system: args.system,
      displayName: args.displayName
    })
  }
  return { workspaceId: args.workspaceId, workspacePath: args.workspacePath }
}
