import { captureRuntimeEnvironmentRequestRevision } from '@/runtime/runtime-environment-revision'
import { createRuntimeImportSessionGuard } from '@/runtime/runtime-file-mutation-rpc'
import { useAppStore } from '@/store'
import { getRepoExecutionHostId, parseExecutionHostId } from '../../../../shared/execution-host'
import { parseWorkspaceKey } from '../../../../shared/workspace-scope'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import { getRelativePathInsideRoot, joinPath } from '@/lib/path'
import { resolveWorktreeOperationRouteForHost } from '@/lib/worktree-operation-route'
import { captureDirectSshMutationExpectation } from '@/lib/ssh-mutation-expectation'
import type { RuntimeFileOperationArgs } from '@/runtime/runtime-file-client-types'
import { managedAgentWorkspaceOptions } from '../sessions/managed-agent-workspace-catalog'
import { selectStudioFileRoots, type StudioFileRoot } from './studio-file-catalog'

export async function loadStudioFileRoots(): Promise<StudioFileRoot[]> {
  const agents = await window.api.managedAgents.list()
  const source = useAppStore.getState()
  await source.fetchFolderWorkspacesForAllHosts()
  const repoIds = new Set(
    agents.flatMap((agent) => {
      if (parseWorkspaceKey(agent.workspaceId)?.type === 'folder') {
        return []
      }
      const repoId = getRepoIdFromWorktreeId(agent.workspaceId)
      return repoId && source.repos.some((repo) => repo.id === repoId) ? [repoId] : []
    })
  )
  await Promise.all(
    source.repos
      .filter((repo) => repoIds.has(repo.id))
      .map((repo) =>
        source.fetchWorktrees(repo.id, { executionHostId: getRepoExecutionHostId(repo) })
      )
  )
  const state = useAppStore.getState()
  return selectStudioFileRoots(managedAgentWorkspaceOptions(state), state.folderWorkspaces, agents)
}

export function isStudioFileSegment(part: string): boolean {
  return !!part && part !== '.' && part !== '..' && !/[\\/\0]/.test(part)
}

export function studioFilePath(root: StudioFileRoot, segments: string[]): string {
  if (segments.some((part) => !isStudioFileSegment(part))) {
    throw new Error('studio_file_path_invalid')
  }
  const path = segments.reduce((base, part) => joinPath(base, part), root.path)
  if (getRelativePathInsideRoot(path, root.path) === null) {
    throw new Error('studio_file_path_outside_root')
  }
  return path
}

export function studioFileContext(root: StudioFileRoot): RuntimeFileOperationArgs {
  const state = useAppStore.getState()
  const registered = managedAgentWorkspaceOptions(state).some(
    (option) =>
      option.id === root.id &&
      option.path === root.path &&
      option.executionHostId === root.executionHostId
  )
  const host = parseExecutionHostId(root.executionHostId)
  if (!registered || !host) {
    throw new Error('studio_file_owner_unavailable')
  }
  const route = resolveWorktreeOperationRouteForHost(state, root.id, host.id)
  if (!route) {
    throw new Error('studio_file_owner_unavailable')
  }
  const connectionId = host.kind === 'ssh' ? host.targetId : undefined
  return {
    settings: { activeRuntimeEnvironmentId: route.runtimeEnvironmentId },
    worktreeId: root.id,
    worktreePath: root.path,
    connectionId,
    ...(connectionId
      ? captureDirectSshMutationExpectation(state, connectionId, route.runtimeEnvironmentId)
      : { expectedExecutionHostId: 'local' }),
    expectedExternalSshTargetId:
      connectionId && !route.runtimeEnvironmentId ? connectionId : undefined
  }
}

export function studioFileUploadContext(root: StudioFileRoot): {
  context: RuntimeFileOperationArgs
  assertCurrent: () => void
} {
  const context = studioFileContext(root)
  const environmentId = context.settings?.activeRuntimeEnvironmentId
  const assertOwner = (): void => {
    const current = studioFileContext(root)
    if (
      current.settings?.activeRuntimeEnvironmentId !== environmentId ||
      current.expectedSshConnectionGeneration !== context.expectedSshConnectionGeneration
    ) {
      throw new Error('studio_file_owner_changed')
    }
  }
  return {
    context,
    assertCurrent: environmentId
      ? createRuntimeImportSessionGuard(
          environmentId,
          captureRuntimeEnvironmentRequestRevision(environmentId),
          assertOwner
        )
      : assertOwner
  }
}
