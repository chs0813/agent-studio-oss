import { posix, win32 } from 'node:path'
import type { Store } from '../persistence'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { OrganizationUnit } from '../../shared/managed-agent-structure-types'
import {
  StudioAgentWorkspacePreviewRequestSchema,
  supportsStudioWorkspaceSystem,
  type StudioAgentWorkspacePreviewRequest,
  type StudioAgentWorkspacePreview
} from '../../shared/studio-agent-workspace'
import {
  managedAgentWorkspaceHost,
  type ManagedAgentWorkspaceSource
} from '../native-session/managed-agent-workspace-host'
import { resolveWorktreeCreateRoute } from '../worktree-create-execution-host-route'
import { studioDepartmentIdentity } from '../studio-tickets/studio-department-create'
import type { StudioHostWorkspaces } from './studio-host-workspaces'
import type { StudioPermanentWorktrees } from './studio-permanent-worktrees'

type PreviewStore = Pick<
  Store,
  | 'getManagedAgentDirectory'
  | 'getRepos'
  | 'getFolderWorkspaces'
  | 'getProjectGroups'
  | 'getAllWorktreeMetaForHost'
> &
  Pick<ManagedAgentWorkspaceSource, 'getWorktreeMeta'>

function selectedDepartment(
  directory: ManagedAgentDirectorySnapshot,
  request: StudioAgentWorkspacePreviewRequest
) {
  const units = directory.organizationUnits ?? []
  const selected = new Set(request.roleIds)
  const roles = directory.roles.filter((role) => selected.has(role.id))
  if (roles.length !== selected.size) {
    throw new Error('studio_agent_department_mismatch')
  }
  const assigned = units.filter((unit) => roles.some((role) => role.organizationUnitId === unit.id))
  if (assigned.length === 1) {
    return assigned[0]
  }
  if (assigned.length > 1) {
    throw new Error('studio_agent_department_mismatch')
  }
  if (request.department.kind === 'none') {
    return null
  }
  if (request.department.kind === 'existing') {
    const chosen = request.department.unitId
    const found = units.find((unit) => unit.id === chosen)
    if (!found) {
      throw new Error('studio_agent_department_mismatch')
    }
    return found
  }
  const identity = studioDepartmentIdentity(units, request.department.name)
  return (
    identity.existing ?? {
      id: identity.unitId,
      name: request.department.name,
      kind: 'department' as const
    }
  )
}

/** Reads original owners only; previewing never creates a department, folder, branch or Agent. */
export async function previewStudioAgentWorkspace(
  deps: {
    store: PreviewStore
    workspaces: (hostId: string) => Pick<StudioHostWorkspaces, 'directories' | 'platform'>
    worktrees: Pick<StudioPermanentWorktrees, 'preview'>
  },
  input: unknown
): Promise<StudioAgentWorkspacePreview | null> {
  const request = StudioAgentWorkspacePreviewRequestSchema.parse(input)
  if (!supportsStudioWorkspaceSystem(request.system)) {
    throw new Error('studio_agent_workspace_system_unsupported')
  }
  const directory = deps.store.getManagedAgentDirectory()
  if (directory.revision !== request.expectedRevision) {
    throw new Error('studio_workspace_preview_stale')
  }
  const unit: Pick<OrganizationUnit, 'id' | 'name' | 'kind' | 'leadRoleId'> | null | undefined =
    selectedDepartment(directory, request)
  if (!unit) {
    return null
  }
  const hostId = managedAgentWorkspaceHost(request.workspaceId, deps.store)
  if (!hostId) {
    throw new Error('studio_agent_workspace_host_unsupported')
  }
  const chief =
    unit.kind === 'group' && Boolean(unit.leadRoleId && request.roleIds.includes(unit.leadRoleId))
  if (unit.kind === 'group' && !chief) {
    throw new Error('studio_agent_department_required')
  }
  if (unit.kind === 'group' && request.mode === 'worktree') {
    throw new Error('studio_chief_worktree_not_default')
  }
  const { directories, platform } = deps.workspaces(hostId)
  if (request.mode === 'worktree') {
    const repo = deps.store.getRepos().find((row) => row.id === request.repoId)
    if (!repo || hostId !== 'local' || resolveWorktreeCreateRoute(repo).kind !== 'local') {
      throw new Error('studio_agent_workspace_host_unsupported')
    }
    const department = await directories.preview(
      { kind: 'department', id: unit.id },
      { kind: 'department', id: unit.id, name: unit.name }
    )
    const paths = platform === 'win32' ? win32 : posix
    const target = await deps.worktrees.preview({
      agentId: request.agentId,
      displayName: request.displayName,
      repoId: repo.id,
      membersRoot: paths.join(paths.dirname(department.folderPath), '成员')
    })
    return { ...target, kind: 'worktree', hostId, revision: directory.revision }
  }
  if (
    Object.values(deps.store.getAllWorktreeMetaForHost(hostId)).some(
      (row) => row.studioOwner?.kind === 'agent' && row.studioOwner.id === request.agentId
    )
  ) {
    throw new Error('studio_workspace_owner_conflict')
  }
  const target = await directories.preview(
    { kind: 'agent', id: request.agentId },
    chief
      ? { kind: 'chief' }
      : {
          kind: 'agent',
          id: request.agentId,
          name: request.displayName,
          department: { id: unit.id, name: unit.name }
        }
  )
  return {
    workspacePath: target.folderPath,
    ...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
    kind: 'folder',
    hostId,
    revision: directory.revision
  }
}
