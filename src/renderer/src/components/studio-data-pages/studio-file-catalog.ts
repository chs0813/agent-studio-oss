import type { FolderWorkspace } from '../../../../shared/folder-workspace-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { folderWorkspaceKey } from '../../../../shared/workspace-scope'
import type { ManagedAgentWorkspaceOption } from '../sessions/managed-agent-workspace-catalog'

export type StudioFileRoot = ManagedAgentWorkspaceOption & {
  path: string
  kind: 'department' | 'agent' | 'collaboration' | 'public'
}

/** Project existing registrations; a stale binding is not authority for another path. */
export function selectStudioFileRoots(
  options: readonly ManagedAgentWorkspaceOption[],
  folders: readonly Pick<
    FolderWorkspace,
    'id' | 'folderPath' | 'isArchived' | 'studioSetup' | 'studioOwner'
  >[],
  agents: readonly Pick<ManagedAgentInstance, 'workspaceId' | 'workspacePath'>[]
): StudioFileRoot[] {
  return options
    .flatMap((option) => {
      if (!option.path || !option.executionHostId) {
        return []
      }
      const folder = folders.find(
        (item) =>
          folderWorkspaceKey(item.id) === option.id &&
          item.folderPath === option.path &&
          !item.isArchived &&
          item.studioSetup === 'ready' &&
          item.studioOwner
      )
      const agent = agents.find(
        (item) => item.workspaceId === option.id && item.workspacePath === option.path
      )
      const kind = folder?.studioOwner?.kind ?? (agent ? 'agent' : undefined)
      return kind ? [{ ...option, path: option.path, kind }] : []
    })
    .sort(
      (left, right) =>
        Number(right.kind === 'public') - Number(left.kind === 'public') ||
        left.displayName.localeCompare(right.displayName)
    )
}
