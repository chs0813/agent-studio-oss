import type { Worktree } from '../../../../shared/worktree/types'
import type { FolderWorkspace } from '../../../../shared/folder-workspace-types'
import { folderWorkspaceKey } from '../../../../shared/workspace-scope'
import { parseExecutionHostId } from '../../../../shared/execution-host'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/resolved-worktree-execution-host'
import type { WorktreeRuntimeOwnerState } from '@/lib/worktree-runtime-owner'

export type ManagedAgentWorkspaceOption = {
  id: string
  displayName: string
  path: string | null
  repoId: string | null
  executionHostId?: string
}

type WorkspaceCatalogState = Omit<
  WorktreeRuntimeOwnerState,
  'worktreesByRepo' | 'folderWorkspaces'
> & {
  worktreesByRepo: Record<
    string,
    readonly Pick<Worktree, 'id' | 'repoId' | 'hostId' | 'path' | 'displayName' | 'isArchived'>[]
  >
  folderWorkspaces: readonly Pick<
    FolderWorkspace,
    | 'id'
    | 'projectGroupId'
    | 'connectionId'
    | 'executionHostId'
    | 'folderPath'
    | 'name'
    | 'isArchived'
    | 'studioSetup'
    | 'studioOwner'
  >[]
}

/** Read the original workspace catalog; never register a second workspace owner. */
export function managedAgentWorkspaceOptions(
  state: WorkspaceCatalogState
): ManagedAgentWorkspaceOption[] {
  const candidates = [
    ...Object.values(state.worktreesByRepo)
      .flat()
      .filter((row) => !row.isArchived)
      .map((row) => ({
        id: row.id,
        displayName: row.displayName,
        path: row.path,
        repoId: row.repoId,
        hostId:
          parseExecutionHostId(row.hostId)?.id ??
          getResolvedExecutionHostIdForWorktree(state, row.id)
      })),
    ...state.folderWorkspaces
      .filter(
        (row) =>
          !row.isArchived && (!(row.studioOwner || row.studioSetup) || row.studioSetup === 'ready')
      )
      .map((row) => ({
        id: folderWorkspaceKey(row.id),
        displayName: row.name,
        path: row.folderPath,
        repoId: null,
        hostId:
          parseExecutionHostId(row.executionHostId)?.id ??
          getResolvedExecutionHostIdForWorktree(state, folderWorkspaceKey(row.id))
      }))
  ]
  const byId = new Map<string, typeof candidates>()
  for (const row of candidates) {
    const rows = byId.get(row.id) ?? []
    rows.push(row)
    byId.set(row.id, rows)
  }
  return [...byId.values()].flatMap((rows) => {
    // The managed binding currently stores a bare workspace ID; an ambiguous host must not be guessed.
    const owners = new Set(rows.map((row) => row.hostId))
    const row = rows[0]
    if (!row.hostId || owners.size !== 1) {
      return []
    }
    return [
      {
        id: row.id,
        displayName: `${row.displayName} · ${row.hostId}`,
        path: row.path,
        repoId: row.repoId,
        executionHostId: row.hostId
      }
    ]
  })
}
